import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import {
  ALLOW_PASSWORD_CHANGE,
  IS_PUBLIC,
  IS_SUPER_ADMIN_ONLY,
  REQUIRE_PERMISSION,
  type PermissionRequirement,
  type ScopeRequirement,
} from '../../common/decorators';
import { RequestContext, type AppRequest } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { verifyAccessToken } from '../auth/tokens';
import { PermissionService } from './permission.service';
import type { ScopeEntry } from './resolver';

export const FORBIDDEN_BODY = {
  code: 'FORBIDDEN',
  message: 'مش مسموح لك تعمل العملية دي',
} as const;

/**
 * Global guard. Every request goes through it:
 *   @Public()                     → open
 *   authenticate (access JWT + live session + active user) → 401 otherwise
 *   mustChangePassword            → 403 PASSWORD_CHANGE_REQUIRED except on /me, /me/password
 *   @Authenticated()              → any logged-in user
 *   @SuperAdminOnly()             → isSuperAdmin
 *   @RequirePermission(key, opts) → resolved permissions, optionally scoped
 * Endpoints with none of these never reach production: BootCheck refuses to start.
 */
@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tx: TransactionManager,
    private readonly perms: PermissionService,
    private readonly audit: AuditService,
    private readonly ctx: RequestContext,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const targets = [context.getHandler(), context.getClass()];
    const flag = (k: string) => !!this.reflector.getAllAndOverride<boolean>(k, targets);
    if (flag(IS_PUBLIC)) return true;

    const req = context.switchToHttp().getRequest<AppRequest>();
    await this.authenticate(req);
    const user = req.user!;

    if (user.mustChangePassword && !flag(ALLOW_PASSWORD_CHANGE)) {
      throw new ForbiddenException({
        code: 'PASSWORD_CHANGE_REQUIRED',
        message: 'يجب تغيير كلمة المرور قبل المتابعة',
      });
    }

    if (flag(IS_SUPER_ADMIN_ONLY)) {
      if (user.isSuperAdmin) return true;
      return this.deny(req, 'super_admin_only', undefined);
    }

    const requirement = this.reflector.getAllAndOverride<PermissionRequirement | undefined>(
      REQUIRE_PERMISSION,
      targets,
    );
    if (!requirement) return true; // @Authenticated(), checked by BootCheck at startup

    const scope = (await requirement.scope?.(req)) ?? undefined;
    const keys = [requirement.key, ...(requirement.and ?? [])];
    let primary: ScopeEntry | null = null;
    for (const key of keys) {
      const grant = await this.perms.can(user.id, key, scope);
      if (!grant) return this.deny(req, key, scope);
      primary ??= grant;
    }
    req.grant = primary!;
    this.ctx.set({ viaDelegation: primary!.viaDelegation });
    return true;
  }

  private async authenticate(req: AppRequest): Promise<void> {
    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    const payload = token ? verifyAccessToken(this.env.JWT_ACCESS_SECRET, token) : null;
    if (!payload) throw new UnauthorizedException();

    const session = await this.tx.client.session.findUnique({
      where: { id: payload.sid },
      select: {
        revokedAt: true,
        expiresAt: true,
        user: {
          select: {
            id: true,
            username: true,
            isActive: true,
            isSuperAdmin: true,
            mustChangePassword: true,
          },
        },
      },
    });
    if (!session || session.revokedAt || session.expiresAt < new Date())
      throw new UnauthorizedException();
    if (session.user.id !== payload.sub || !session.user.isActive)
      throw new UnauthorizedException();

    req.user = {
      id: session.user.id,
      username: session.user.username,
      isSuperAdmin: session.user.isSuperAdmin,
      mustChangePassword: session.user.mustChangePassword,
      sessionId: payload.sid,
    };
    this.ctx.set({ userId: session.user.id, isSuperAdmin: session.user.isSuperAdmin });
  }

  private async deny(
    req: AppRequest,
    action: string,
    scope: ScopeRequirement | undefined,
  ): Promise<never> {
    await this.audit.recordStandaloneSafe({
      action,
      entityType: 'endpoint',
      entityId: `${req.method} ${req.route?.path ?? req.path}`,
      factoryId: scope?.factoryId ?? null,
      result: 'DENIED',
      reason: scope?.warehouseId
        ? `permission denied (warehouse ${scope.warehouseId})`
        : 'permission denied',
    });
    throw new ForbiddenException(FORBIDDEN_BODY);
  }
}
