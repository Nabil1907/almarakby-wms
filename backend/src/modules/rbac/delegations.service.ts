import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isPermissionKey } from '../../common/permissions';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { PermissionService } from './permission.service';
import type { CreateDelegationDto } from './rbac.dto';
import { DelegationRepository } from './delegation.repository';
import { OverrideRepository } from './override.repository';
import { UserRepository } from '../users/user.repository';

@Injectable()
export class DelegationsService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly delegations: DelegationRepository,
    private readonly overrides: OverrideRepository,
    private readonly users: UserRepository,
    private readonly audit: AuditService,
    private readonly perms: PermissionService,
    private readonly ctx: RequestContext,
  ) {}

  candidates(selfId: string) {
    return this.users.findDelegationCandidates(selfId);
  }

  /** Active and upcoming (not revoked, not yet ended). */
  list() {
    return this.delegations.findOpen();
  }

  /**
   * One Delegation plus one ALLOW override per key and per scope the delegator holds it in
   * (`fromUserId` is the current user). Re-delegating a delegated grant is refused.
   */
  async create(dto: CreateDelegationDto) {
    const fromUserId = this.ctx.requireUserId();
    const now = new Date();
    if (dto.toUserId === fromUserId) {
      throw new BadRequestException({
        code: 'CANNOT_DELEGATE_TO_SELF',
        message: 'مينفعش تفوّض لنفسك',
      });
    }
    if (dto.validTo <= dto.validFrom || dto.validTo <= now) {
      throw new BadRequestException({ code: 'INVALID_WINDOW', message: 'مدة التفويض غير صحيحة' });
    }
    const unknown = dto.permissionKeys.filter((k) => !isPermissionKey(k));
    if (unknown.length)
      throw new BadRequestException({
        code: 'UNKNOWN_PERMISSION',
        message: 'صلاحية غير معروفة',
        details: unknown,
      });

    const mine = await this.perms.resolve(fromUserId);
    const rows: {
      key: string;
      type: 'ALL' | 'FACTORY' | 'WAREHOUSE';
      factoryId: string | null;
      warehouseId: string | null;
    }[] = [];
    const notHeld: string[] = [];
    for (const key of dto.permissionKeys) {
      const own = (mine[key]?.scopes ?? []).filter((s) => !s.viaDelegation);
      if (own.length === 0) notHeld.push(key);
      for (const s of own)
        rows.push({
          key,
          type: s.type,
          factoryId: s.factoryId ?? null,
          warehouseId: s.warehouseId ?? null,
        });
    }
    if (notHeld.length) {
      throw new ForbiddenException({
        code: 'CANNOT_GRANT_UNHELD',
        message: 'مينفعش تفوّض صلاحية انت نفسك معندكش',
        details: notHeld,
      });
    }

    const created = await this.tx.run(async () => {
      const to = await this.users.findById(dto.toUserId);
      if (!to || !to.isActive)
        throw new BadRequestException({
          code: 'USER_NOT_FOUND',
          message: 'المستخدم غير موجود أو موقوف',
        });
      if (to.isSuperAdmin)
        throw new BadRequestException({
          code: 'SUPER_ADMIN_PROTECTED',
          message: 'مدير النظام عنده كل الصلاحيات أصلًا',
        });
      const delegation = await this.delegations.create({
        fromUserId,
        toUserId: dto.toUserId,
        validFrom: dto.validFrom,
        validTo: dto.validTo,
        reason: dto.reason,
        createdById: fromUserId,
      });
      await this.overrides.createMany(
        rows.map((r) => ({
          userId: dto.toUserId,
          permissionKey: r.key,
          effect: 'ALLOW' as const,
          scopeType: r.type,
          factoryId: r.factoryId,
          warehouseId: r.warehouseId,
          validFrom: dto.validFrom,
          validTo: dto.validTo,
          reason: dto.reason,
          createdById: fromUserId,
          delegationId: delegation.id,
        })),
      );
      await this.audit.record({
        action: 'permissions.delegate',
        entityType: 'Delegation',
        entityId: delegation.id,
        before: null,
        after: {
          fromUserId,
          toUserId: dto.toUserId,
          permissionKeys: [...dto.permissionKeys].sort(),
          validFrom: dto.validFrom,
          validTo: dto.validTo,
          reason: dto.reason,
        },
      });
      return this.delegations.getView(delegation.id);
    });
    await this.perms.invalidate(dto.toUserId);
    return created;
  }

  async revoke(id: string) {
    const actorId = this.ctx.requireUserId();
    let toUserId = '';
    const result = await this.tx.run(async () => {
      const d = await this.delegations.findWithKeys(id);
      if (!d) throw new NotFoundException();
      if (d.revokedAt)
        throw new ConflictException({ code: 'ALREADY_REVOKED', message: 'التفويض ملغي قبل كده' });
      toUserId = d.toUserId;
      const now = new Date();
      await this.delegations.revoke(id, actorId, now);
      await this.overrides.revokeByDelegation(id, actorId, now);
      await this.audit.record({
        action: 'permissions.delegation_revoke',
        entityType: 'Delegation',
        entityId: id,
        before: { revokedAt: null, permissionKeys: d.overrides.map((o) => o.permissionKey).sort() },
        after: { revokedAt: now },
      });
      return this.delegations.getView(id);
    });
    await this.perms.invalidate(toUserId);
    return result;
  }
}
