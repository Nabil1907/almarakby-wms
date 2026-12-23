import { Body, Controller, Get, HttpCode, Patch, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { CookieOptions, Response } from 'express';
import { AllowWhenPasswordChangeRequired, Authenticated, Public } from '../../common/decorators';
import type { AppRequest } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { PermissionService } from '../rbac/permission.service';
import { AuditService } from '../audit/audit.service';
import { ChangePasswordDto, LoginDto, UpdateMeDto } from './auth.dto';
import { AuthService, type AuthResult } from './auth.service';
import { REFRESH_COOKIE, REFRESH_TTL_MS } from './tokens';

const cookieOptions: CookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: 'strict',
  path: '/auth',
};

function setRefreshCookie(res: Response, token: string): void {
  res.cookie(REFRESH_COOKIE, token, { ...cookieOptions, maxAge: REFRESH_TTL_MS });
}

function body({ accessToken, expiresIn, user }: AuthResult) {
  return { accessToken, expiresIn, user };
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('login')
  @Public()
  @HttpCode(200)
  async login(@Body() dto: LoginDto, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.login(dto.username, dto.password);
    setRefreshCookie(res, result.refreshToken);
    return body(result);
  }

  @Post('refresh')
  @Public()
  @HttpCode(200)
  async refresh(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.refresh(
      (req.cookies as Record<string, string> | undefined)?.[REFRESH_COOKIE],
    );
    setRefreshCookie(res, result.refreshToken);
    return body(result);
  }

  /** Public on purpose: it must work with an expired access token. It acts on the refresh cookie. */
  @Post('logout')
  @Public()
  @HttpCode(204)
  async logout(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.auth.logout((req.cookies as Record<string, string> | undefined)?.[REFRESH_COOKIE]);
    res.clearCookie(REFRESH_COOKIE, cookieOptions);
  }
}

const ME_VIEW = {
  id: true,
  username: true,
  fullNameAr: true,
  fullNameEn: true,
  preferredLanguage: true,
  phone: true,
  isSuperAdmin: true,
  mustChangePassword: true,
} as const;

@ApiTags('me')
@Controller('me')
export class MeController {
  constructor(
    private readonly tx: TransactionManager,
    private readonly auth: AuthService,
    private readonly perms: PermissionService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @Authenticated()
  @AllowWhenPasswordChangeRequired()
  async me(@Req() req: AppRequest) {
    return this.tx.client.user.findUniqueOrThrow({ where: { id: req.user!.id }, select: ME_VIEW });
  }

  /** A user changes their own interface language. */
  @Patch()
  @Authenticated()
  @AllowWhenPasswordChangeRequired()
  async update(@Req() req: AppRequest, @Body() dto: UpdateMeDto) {
    return this.tx.run(async () => {
      const before = await this.tx.client.user.findUniqueOrThrow({
        where: { id: req.user!.id },
        select: ME_VIEW,
      });
      const after = await this.tx.client.user.update({
        where: { id: req.user!.id },
        data: { preferredLanguage: dto.preferredLanguage },
        select: ME_VIEW,
      });
      if (before.preferredLanguage !== after.preferredLanguage) {
        await this.audit.record({
          action: 'users.update',
          entityType: 'User',
          entityId: after.id,
          before,
          after,
        });
      }
      return after;
    });
  }

  @Post('password')
  @Authenticated()
  @AllowWhenPasswordChangeRequired()
  @HttpCode(204)
  async changePassword(@Req() req: AppRequest, @Body() dto: ChangePasswordDto): Promise<void> {
    await this.auth.changePassword(
      req.user!.id,
      req.user!.sessionId,
      dto.currentPassword,
      dto.newPassword,
    );
  }

  /** What the frontend uses to show or hide everything. */
  @Get('permissions')
  @Authenticated()
  async permissions(@Req() req: AppRequest) {
    const resolved = await this.perms.resolve(req.user!.id);
    return Object.values(resolved)
      .filter((p) => p.scopes.length > 0)
      .map((p) => ({
        key: p.key,
        scopes: p.scopes.map((s) => ({
          type: s.type,
          ...(s.factoryId ? { factoryId: s.factoryId } : {}),
          ...(s.warehouseId ? { warehouseId: s.warehouseId } : {}),
        })),
        viaDelegation: p.viaDelegation,
      }));
  }
}
