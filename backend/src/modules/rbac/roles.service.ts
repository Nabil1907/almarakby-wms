import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { isPermissionKey } from '../../common/permissions';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { PermissionService } from './permission.service';
import type { CloneRoleDto, CreateRoleDto, UpdateRoleDto } from './rbac.dto';
import { isUniqueViolation } from '../../prisma/errors';
import { RoleRepository, type RoleWithPermissions } from './role.repository';

const present = (r: RoleWithPermissions) => ({
  id: r.id,
  code: r.code,
  nameAr: r.nameAr,
  nameEn: r.nameEn,
  description: r.description,
  isSystem: r.isSystem,
  isActive: r.isActive,
  userCount: r._count.userRoles,
  permissionKeys: r.rolePermissions.map((p) => p.permissionKey).sort(),
});

const snapshot = (r: RoleWithPermissions) => ({
  code: r.code,
  nameAr: r.nameAr,
  nameEn: r.nameEn,
  description: r.description,
  isActive: r.isActive,
});

/** Always holds every key, so nobody can lock the administrators out. */
const LOCKED_ROLE = 'super_admin';

@Injectable()
export class RolesService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly roles: RoleRepository,
    private readonly audit: AuditService,
    private readonly perms: PermissionService,
    private readonly ctx: RequestContext,
  ) {}

  async list() {
    const rows = await this.roles.findAllWithPermissions();
    return rows.map(present);
  }

  async create(dto: CreateRoleDto) {
    try {
      return await this.tx.run(async () => {
        const row = await this.roles.createWithPermissions(
          { ...dto, createdById: this.ctx.userId ?? null },
          [],
        );
        await this.audit.record({
          action: 'roles.create',
          entityType: 'Role',
          entityId: row.id,
          after: snapshot(row),
        });
        return present(row);
      });
    } catch (e) {
      this.rethrowDuplicate(e);
    }
  }

  async update(id: string, dto: UpdateRoleDto) {
    const result = await this.tx.run(async () => {
      const before = await this.find(id);
      if (before.code === LOCKED_ROLE && dto.isActive === false) {
        throw new ForbiddenException({
          code: 'ADMIN_ROLE_LOCKED',
          message: 'دور مدير النظام مينفعش يتوقف',
        });
      }
      const row = await this.roles.update(id, dto);
      await this.audit.record({
        action: 'roles.update',
        entityType: 'Role',
        entityId: id,
        before: snapshot(before),
        after: snapshot(row),
      });
      return present(row);
    });
    await this.perms.invalidateRole(id); // activating/deactivating changes who holds what
    return result;
  }

  async clone(id: string, dto: CloneRoleDto) {
    try {
      return await this.tx.run(async () => {
        const source = await this.find(id);
        const keys = source.rolePermissions.map((p) => p.permissionKey);
        await this.assertActorHolds(keys);
        const row = await this.roles.createWithPermissions(
          {
            code: dto.code,
            nameAr: dto.nameAr,
            nameEn: dto.nameEn,
            description: source.description,
            createdById: this.ctx.userId ?? null,
          },
          keys,
        );
        await this.audit.record({
          action: 'roles.clone',
          entityType: 'Role',
          entityId: row.id,
          after: { ...snapshot(row), clonedFrom: source.code, permissionKeys: keys.sort() },
        });
        return present(row);
      });
    } catch (e) {
      this.rethrowDuplicate(e);
    }
  }

  /** Replaces the role's key list; the server works out and audits what was added and removed. */
  async setPermissions(id: string, keys: string[]) {
    const bad = keys.filter((k) => !isPermissionKey(k));
    if (bad.length)
      throw new BadRequestException({
        code: 'UNKNOWN_PERMISSION',
        message: 'صلاحية غير معروفة',
        details: bad,
      });

    const result = await this.tx.run(async () => {
      const role = await this.find(id);
      if (role.code === LOCKED_ROLE) {
        throw new ForbiddenException({
          code: 'ADMIN_ROLE_LOCKED',
          message: 'صلاحيات دور مدير النظام مينفعش تتعدل',
        });
      }
      const current = new Set(role.rolePermissions.map((p) => p.permissionKey));
      const next = new Set(keys);
      const added = [...next].filter((k) => !current.has(k)).sort();
      const removed = [...current].filter((k) => !next.has(k)).sort();
      await this.assertActorHolds(added);
      await this.roles.removePermissions(id, removed);
      await this.roles.addPermissions(id, added);
      await this.audit.record({
        action: 'roles.permissions_update',
        entityType: 'Role',
        entityId: id,
        before: { permissionKeys: [...current].sort() },
        after: {
          permissionKeys: [...next].sort(),
          permissionsAdded: added,
          permissionsRemoved: removed,
        },
      });
      return present(await this.find(id));
    });
    await this.perms.invalidateRole(id);
    return result;
  }

  async remove(id: string) {
    await this.tx.run(async () => {
      const role = await this.find(id);
      if (role.isSystem) {
        throw new ForbiddenException({ code: 'SYSTEM_ROLE', message: 'أدوار النظام مينفعش تتمسح' });
      }
      if (role._count.userRoles > 0) {
        throw new ConflictException({
          code: 'ROLE_IN_USE',
          message: 'الدور مسند لمستخدمين، وقّفه بدل ما تمسحه',
        });
      }
      await this.roles.deleteWithPermissions(id);
      await this.audit.record({
        action: 'roles.delete',
        entityType: 'Role',
        entityId: id,
        before: {
          ...snapshot(role),
          permissionKeys: role.rolePermissions.map((p) => p.permissionKey).sort(),
        },
        after: null,
      });
    });
  }

  /** A non-super-admin cannot hand out a key they do not hold themselves. */
  private async assertActorHolds(keys: string[]): Promise<void> {
    if (this.ctx.isSuperAdmin || keys.length === 0) return;
    const actor = this.ctx.requireUserId();
    const missing: string[] = [];
    for (const k of keys) if (!(await this.perms.can(actor, k))) missing.push(k);
    if (missing.length) {
      throw new ForbiddenException({
        code: 'CANNOT_GRANT_UNHELD',
        message: 'مينفعش تمنح صلاحية انت نفسك معندكش',
        details: missing,
      });
    }
  }

  private async find(id: string) {
    const row = await this.roles.findWithPermissions(id);
    if (!row) throw new NotFoundException();
    return row;
  }

  private rethrowDuplicate(e: unknown): never {
    if (isUniqueViolation(e)) {
      throw new ConflictException({ code: 'ROLE_CODE_TAKEN', message: 'كود الدور مستخدم قبل كده' });
    }
    throw e;
  }
}
