import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PERMISSION_KEYS, isPermissionKey } from '../../common/permissions';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { PermissionService } from './permission.service';
import type { CreateOverrideDto } from './rbac.dto';
import { overrideIsActive } from './resolver';
import { resolveScope } from './scope.util';
import { OverrideRepository } from './override.repository';
import { UserRepository } from '../users/user.repository';
import { FactoryRepository } from '../structure/factory.repository';
import { WarehouseRepository } from '../structure/warehouse.repository';

export type OverrideStatus = 'active' | 'upcoming' | 'expired' | 'revoked';

export function overrideStatus(
  o: { validFrom: Date; validTo: Date | null; revokedAt: Date | null },
  now = new Date(),
): OverrideStatus {
  if (o.revokedAt) return 'revoked';
  if (overrideIsActive(o, now)) return 'active';
  return o.validFrom > now ? 'upcoming' : 'expired';
}

const SELF = { code: 'CANNOT_EDIT_SELF', message: 'مينفعش تعدّل صلاحيات نفسك' };

@Injectable()
export class OverridesService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly overrides: OverrideRepository,
    private readonly users: UserRepository,
    private readonly factories: FactoryRepository,
    private readonly warehouses: WarehouseRepository,
    private readonly audit: AuditService,
    private readonly perms: PermissionService,
    private readonly ctx: RequestContext,
  ) {}

  async list(userId: string, status?: OverrideStatus) {
    const rows = await this.overrides.findAllOfUser(userId);
    const now = new Date();
    return rows
      .map((r) => ({ ...r, status: overrideStatus(r, now) }))
      .filter((r) => !status || r.status === status);
  }

  async create(userId: string, dto: CreateOverrideDto) {
    const actorId = this.ctx.requireUserId();
    if (userId === actorId) throw new ForbiddenException(SELF);
    if (!isPermissionKey(dto.permissionKey)) {
      throw new BadRequestException({ code: 'UNKNOWN_PERMISSION', message: 'صلاحية غير معروفة' });
    }
    const validFrom = dto.validFrom ?? new Date();
    if (dto.validTo && dto.validTo <= validFrom) {
      throw new BadRequestException({
        code: 'INVALID_WINDOW',
        message: 'تاريخ النهاية لازم يكون بعد البداية',
      });
    }

    const row = await this.tx.run(async () => {
      const target = await this.users.findById(userId);
      if (!target) throw new NotFoundException();
      if (target.isSuperAdmin) {
        throw new ForbiddenException({
          code: 'SUPER_ADMIN_PROTECTED',
          message: 'صلاحيات مدير النظام مينفعش تتغير',
        });
      }
      const scope = await resolveScope(
        { factories: this.factories, warehouses: this.warehouses },
        dto,
      );
      if (dto.effect === 'ALLOW' && !this.ctx.isSuperAdmin) {
        const grant = await this.perms.can(actorId, dto.permissionKey, {
          factoryId: scope.factoryId,
          warehouseId: scope.warehouseId,
        });
        // Only what you hold yourself, in that scope, and not through a delegation (no chains).
        // An ALL-scope override needs an ALL grant.
        const coversAll = dto.scopeType !== 'ALL' || grant?.type === 'ALL';
        if (!grant || grant.viaDelegation || !coversAll) {
          throw new ForbiddenException({
            code: 'CANNOT_GRANT_UNHELD',
            message: 'مينفعش تمنح صلاحية انت نفسك معندكش في النطاق ده',
          });
        }
      }
      const created = await this.overrides.create({
        userId,
        permissionKey: dto.permissionKey,
        effect: dto.effect,
        scopeType: dto.scopeType,
        ...scope,
        validFrom,
        validTo: dto.validTo ?? null,
        reason: dto.reason,
        createdById: actorId,
      });
      await this.audit.record({
        action: 'permissions.override_create',
        entityType: 'UserPermissionOverride',
        entityId: created.id,
        factoryId: scope.factoryId,
        before: null,
        after: {
          userId,
          permissionKey: dto.permissionKey,
          effect: dto.effect,
          scopeType: dto.scopeType,
          factoryId: scope.factoryId,
          warehouseId: scope.warehouseId,
          validFrom,
          validTo: dto.validTo ?? null,
          reason: dto.reason,
        },
      });
      return created;
    });
    await this.perms.invalidate(userId);
    return { ...row, status: overrideStatus(row) };
  }

  async revoke(overrideId: string) {
    const actorId = this.ctx.requireUserId();
    let userId = '';
    const row = await this.tx.run(async () => {
      const before = await this.overrides.findById(overrideId);
      if (!before) throw new NotFoundException();
      userId = before.userId;
      if (userId === actorId) throw new ForbiddenException(SELF);
      if (before.delegationId) {
        throw new ConflictException({
          code: 'USE_DELEGATION_REVOKE',
          message: 'ده جزء من تفويض، الغي التفويض نفسه',
        });
      }
      if (before.revokedAt)
        throw new ConflictException({ code: 'ALREADY_REVOKED', message: 'الاستثناء ملغي قبل كده' });
      const now = new Date();
      // Nothing is deleted: revoking closes the window and records who did it.
      const updated = await this.overrides.revoke(overrideId, actorId, now);
      await this.audit.record({
        action: 'permissions.override_revoke',
        entityType: 'UserPermissionOverride',
        entityId: overrideId,
        factoryId: before.factoryId,
        before: { revokedAt: null, validTo: before.validTo },
        after: { revokedAt: now, validTo: now },
      });
      return updated;
    });
    await this.perms.invalidate(userId);
    return { ...row, status: overrideStatus(row) };
  }

  /** Every key the user holds, with its scopes and where each grant comes from. */
  async effective(userId: string) {
    const user = await this.users.findName(userId);
    if (!user) throw new NotFoundException();
    const resolved = await this.perms.resolve(userId);
    return {
      user,
      permissions: PERMISSION_KEYS.filter((k) => resolved[k]).map((k) => resolved[k]),
    };
  }
}
