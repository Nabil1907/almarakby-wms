import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { isPermissionKey } from '../../common/permissions';
import { RequestContext } from '../../common/request-context';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { PermissionService } from './permission.service';
import type { CloneRoleDto, CreateRoleDto, UpdateRoleDto } from './rbac.dto';

const roleInclude = {
  rolePermissions: { select: { permissionKey: true } },
  _count: { select: { userRoles: true } },
} satisfies Prisma.RoleInclude;

type RoleRow = Prisma.RoleGetPayload<{ include: typeof roleInclude }>;

const present = (r: RoleRow) => ({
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

const snapshot = (r: RoleRow) => ({
  code: r.code,
  nameAr: r.nameAr,
  nameEn: r.nameEn,
  description: r.description,
  isActive: r.isActive,
});

@Injectable()
export class RolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly perms: PermissionService,
    private readonly ctx: RequestContext,
  ) {}

  async list() {
    const rows = await this.prisma.role.findMany({
      include: roleInclude,
      orderBy: { code: 'asc' },
    });
    return rows.map(present);
  }

  async create(dto: CreateRoleDto) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const row = await tx.role.create({
          data: { ...dto, createdById: this.ctx.userId ?? null },
          include: roleInclude,
        });
        await this.audit.record(tx, {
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
    const result = await this.prisma.$transaction(async (tx) => {
      const before = await this.find(tx, id);
      if (before.code === 'owner' && dto.isActive === false) {
        throw new ForbiddenException({
          code: 'OWNER_ROLE_LOCKED',
          message: 'دور المالك مينفعش يتوقف',
        });
      }
      const row = await tx.role.update({ where: { id }, data: dto, include: roleInclude });
      await this.audit.record(tx, {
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
      return await this.prisma.$transaction(async (tx) => {
        const source = await this.find(tx, id);
        const keys = source.rolePermissions.map((p) => p.permissionKey);
        await this.assertActorHolds(keys);
        const row = await tx.role.create({
          data: {
            code: dto.code,
            nameAr: dto.nameAr,
            nameEn: dto.nameEn,
            description: source.description,
            createdById: this.ctx.userId ?? null,
            rolePermissions: { create: keys.map((permissionKey) => ({ permissionKey })) },
          },
          include: roleInclude,
        });
        await this.audit.record(tx, {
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

    const result = await this.prisma.$transaction(async (tx) => {
      const role = await this.find(tx, id);
      if (role.code === 'owner') {
        throw new ForbiddenException({
          code: 'OWNER_ROLE_LOCKED',
          message: 'صلاحيات دور المالك مينفعش تتعدل',
        });
      }
      const current = new Set(role.rolePermissions.map((p) => p.permissionKey));
      const next = new Set(keys);
      const added = [...next].filter((k) => !current.has(k)).sort();
      const removed = [...current].filter((k) => !next.has(k)).sort();
      await this.assertActorHolds(added);
      if (removed.length)
        await tx.rolePermission.deleteMany({
          where: { roleId: id, permissionKey: { in: removed } },
        });
      if (added.length)
        await tx.rolePermission.createMany({
          data: added.map((permissionKey) => ({ roleId: id, permissionKey })),
        });
      await this.audit.record(tx, {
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
      return present(await this.find(tx, id));
    });
    await this.perms.invalidateRole(id);
    return result;
  }

  async remove(id: string) {
    await this.prisma.$transaction(async (tx) => {
      const role = await this.find(tx, id);
      if (role.isSystem) {
        throw new ForbiddenException({ code: 'SYSTEM_ROLE', message: 'أدوار النظام مينفعش تتمسح' });
      }
      if (role._count.userRoles > 0) {
        throw new ConflictException({
          code: 'ROLE_IN_USE',
          message: 'الدور مسند لمستخدمين، وقّفه بدل ما تمسحه',
        });
      }
      await tx.rolePermission.deleteMany({ where: { roleId: id } });
      await tx.role.delete({ where: { id } });
      await this.audit.record(tx, {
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

  private async find(tx: Prisma.TransactionClient, id: string) {
    const row = await tx.role.findUnique({ where: { id }, include: roleInclude });
    if (!row) throw new NotFoundException();
    return row;
  }

  private rethrowDuplicate(e: unknown): never {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      throw new ConflictException({ code: 'ROLE_CODE_TAKEN', message: 'كود الدور مستخدم قبل كده' });
    }
    throw e;
  }
}
