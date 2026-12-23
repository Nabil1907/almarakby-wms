import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  HttpException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { RequestContext } from '../../common/request-context';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { SettingsService } from '../settings/settings.service';
import { getDummyHash, hashPassword, verifyPassword } from './password';
import {
  ACCESS_TTL_SECONDS,
  REFRESH_TTL_MS,
  hashToken,
  newRefreshToken,
  parseRefreshToken,
  safeEqualHex,
  signAccessToken,
} from './tokens';
import { UserRepository } from '../users/user.repository';
import { SessionRepository } from './session.repository';

export const MAX_FAILED_LOGINS = 5;
export const LOCK_MINUTES = 15;

const INVALID_CREDENTIALS = {
  code: 'INVALID_CREDENTIALS',
  message: 'بيانات الدخول غير صحيحة',
};

export interface AuthUserView {
  id: string;
  username: string;
  fullNameAr: string;
  fullNameEn: string;
  preferredLanguage: string;
  mustChangePassword: boolean;
}

export interface AuthResult {
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
  user: AuthUserView;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly users: UserRepository,
    private readonly sessions: SessionRepository,
    private readonly audit: AuditService,
    private readonly ctx: RequestContext,
    private readonly settings: SettingsService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async login(username: string, password: string): Promise<AuthResult> {
    const user = await this.users.findByUsername(username);
    // Same work for known and unknown usernames: always one argon2 verification.
    const passwordOk = await verifyPassword(user?.passwordHash ?? (await getDummyHash()), password);
    const now = new Date();

    if (!user) {
      await this.audit.recordStandaloneSafe({
        action: 'auth.login_failed',
        entityType: 'User',
        result: 'FAILED',
        reason: 'unknown_user',
        after: { username },
      });
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    if (user.lockedUntil && user.lockedUntil > now) {
      const minutesLeft = Math.ceil((user.lockedUntil.getTime() - now.getTime()) / 60_000);
      await this.audit.recordStandaloneSafe({
        action: 'auth.login_failed',
        entityType: 'User',
        entityId: user.id,
        actorUserId: user.id,
        result: 'DENIED',
        reason: 'locked',
      });
      throw new HttpException(
        {
          code: 'ACCOUNT_LOCKED',
          message: `الحساب مغلق مؤقتًا. حاول بعد ${minutesLeft} دقيقة`,
          messageEn: `The account is temporarily locked. Try again in ${minutesLeft} minute(s)`,
          details: { minutesLeft },
        },
        429,
      );
    }

    if (!passwordOk || !user.isActive) {
      await this.registerFailure(
        user.id,
        user.failedLoginCount,
        user.isActive ? 'bad_password' : 'inactive',
      );
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    return this.tx.run(async () => {
      await this.users.recordLogin(user.id, now);
      const result = await this.createSession(user, null);
      await this.audit.record({
        action: 'auth.login',
        entityType: 'User',
        entityId: user.id,
        actorUserId: user.id,
      });
      return result;
    });
  }

  private async registerFailure(
    userId: string,
    previousFailures: number,
    reason: string,
  ): Promise<void> {
    const failures = previousFailures + 1;
    const lock = failures >= MAX_FAILED_LOGINS;
    await this.tx.run(async () => {
      if (lock) await this.users.lockUntil(userId, new Date(Date.now() + LOCK_MINUTES * 60_000));
      else await this.users.setFailedLogins(userId, failures);
      await this.audit.record({
        action: 'auth.login_failed',
        entityType: 'User',
        entityId: userId,
        actorUserId: userId,
        result: 'FAILED',
        reason,
      });
      if (lock) {
        await this.audit.record({
          action: 'auth.lockout',
          entityType: 'User',
          entityId: userId,
          actorUserId: userId,
          result: 'DENIED',
          reason: `${MAX_FAILED_LOGINS} failed logins: locked for ${LOCK_MINUTES} minutes`,
        });
      }
    });
  }

  private async createSession(user: AuthUserView, replaces: string | null): Promise<AuthResult> {
    const sessionId = randomUUID();
    const refresh = newRefreshToken(sessionId);
    await this.sessions.create({
      id: sessionId,
      userId: user.id,
      refreshTokenHash: refresh.hash,
      userAgent: this.ctx.userAgent ?? null,
      ip: this.ctx.ip ?? null,
      expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
    });
    if (replaces) await this.sessions.markRotated(replaces, sessionId);
    return {
      accessToken: signAccessToken(this.env.JWT_ACCESS_SECRET, { sub: user.id, sid: sessionId }),
      expiresIn: ACCESS_TTL_SECONDS,
      refreshToken: refresh.token,
      user: {
        id: user.id,
        username: user.username,
        fullNameAr: user.fullNameAr,
        fullNameEn: user.fullNameEn,
        preferredLanguage: user.preferredLanguage,
        mustChangePassword: user.mustChangePassword,
      },
    };
  }

  /**
   * Rotates the refresh token. Presenting an already-rotated token is normally theft (every
   * session is revoked) - UNLESS it was rotated less than `auth.refreshGraceSeconds` ago: two
   * browser tabs refreshing at the same moment both present the same (now-rotated) token, and
   * that is not theft. In the grace window the caller gets the tokens of whichever session is at
   * the end of the replacement chain (walked up to 3 hops), rotated once more so it has its own
   * fresh secret; after the window, reuse still revokes everything.
   */
  async refresh(token: unknown): Promise<AuthResult> {
    const parsed = parseRefreshToken(token);
    if (!parsed) throw new UnauthorizedException();
    const graceSeconds = (await this.settings.getAll())['auth.refreshGraceSeconds'];

    // Thrown exceptions roll back the WHOLE transaction - including the revocations that must
    // stand even when the request itself ends in 401. So the unauthorized paths return a sentinel
    // instead of throwing, the transaction always commits, and the throw happens after, outside it.
    const outcome = await this.tx.run(async (): Promise<AuthResult | 'unauthorized'> => {
      const session = await this.sessions.lockWithUser(parsed.sessionId);
      if (!session || !safeEqualHex(session.refreshTokenHash, hashToken(token as string)))
        return 'unauthorized';

      if (session.replacedById) {
        const withinGrace =
          session.revokedReason === 'rotated' &&
          session.revokedAt !== null &&
          Date.now() - session.revokedAt.getTime() < graceSeconds * 1000;
        if (withinGrace) {
          let current = session;
          for (let hop = 0; hop < 3 && current.replacedById; hop++) {
            current = await this.sessions.getWithUser(current.replacedById);
          }
          if (current.replacedById || current.revokedAt) return 'unauthorized';
          await this.audit.record({
            action: 'auth.refresh_grace',
            entityType: 'Session',
            entityId: session.id,
            actorUserId: session.userId,
            reason: `refresh token reused ${Math.round((Date.now() - session.revokedAt!.getTime()) / 1000)}s after rotation (within the ${graceSeconds}s grace window): same chain, not theft`,
          });
          return this.createSession(current.user, current.id);
        }
        // A rotated token came back outside the grace window: someone has a copy. Burn every session.
        await this.sessions.revokeAllOfUser(session.userId, 'token_reuse');
        await this.audit.record({
          action: 'auth.token_reuse',
          entityType: 'Session',
          entityId: session.id,
          actorUserId: session.userId,
          result: 'DENIED',
          reason: 'refresh token reuse: all sessions revoked',
        });
        return 'unauthorized';
      }
      if (session.revokedAt || session.expiresAt < new Date()) return 'unauthorized';
      if (!session.user.isActive) {
        await this.revokeAllSessions(session.userId, 'user_deactivated');
        return 'unauthorized';
      }
      return this.createSession(session.user, session.id);
    });
    if (outcome === 'unauthorized') throw new UnauthorizedException();
    return outcome;
  }

  /** Idempotent: unknown or already revoked tokens are ignored. */
  async logout(token: unknown): Promise<void> {
    const parsed = parseRefreshToken(token);
    if (!parsed) return;
    const session = await this.sessions.findById(parsed.sessionId);
    if (
      !session ||
      session.revokedAt ||
      !safeEqualHex(session.refreshTokenHash, hashToken(token as string))
    )
      return;
    await this.tx.run(async () => {
      await this.sessions.revoke(session.id, 'logout');
      await this.audit.record({
        action: 'auth.logout',
        entityType: 'User',
        entityId: session.userId,
        actorUserId: session.userId,
      });
    });
  }

  async changePassword(
    userId: string,
    sessionId: string,
    current: string,
    next: string,
  ): Promise<void> {
    const user = await this.users.getById(userId);
    if (!(await verifyPassword(user.passwordHash, current))) {
      await this.audit.recordStandaloneSafe({
        action: 'auth.password_change',
        entityType: 'User',
        entityId: userId,
        result: 'FAILED',
        reason: 'wrong_current_password',
      });
      throw new BadRequestException({
        code: 'INVALID_CURRENT_PASSWORD',
        message: 'كلمة المرور الحالية غير صحيحة',
      });
    }
    if (await verifyPassword(user.passwordHash, next)) {
      throw new BadRequestException({
        code: 'PASSWORD_UNCHANGED',
        message: 'كلمة المرور الجديدة يجب أن تختلف عن الحالية',
      });
    }
    const passwordHash = await hashPassword(next);
    await this.tx.run(async () => {
      await this.users.setOwnPassword(userId, passwordHash);
      await this.sessions.revokeAllOfUser(userId, 'password_changed', sessionId);
      await this.audit.record({
        action: 'auth.password_change',
        entityType: 'User',
        entityId: userId,
        before: { mustChangePassword: user.mustChangePassword },
        after: { mustChangePassword: false },
      });
    });
  }

  revokeAllSessions(userId: string, reason: string): Promise<number> {
    return this.sessions.revokeAllOfUser(userId, reason);
  }
}
