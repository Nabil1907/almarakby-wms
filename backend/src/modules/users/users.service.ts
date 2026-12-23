import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { RequestContext } from '../../common/request-context';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import { hashPassword } from '../auth/password';
import { PermissionService } from '../rbac/permission.service';
import type {
  AssignRoleDto,
  CreateUserDto,
  ListUsersDto,
  ResetPasswordDto,
  UpdateUserDto,
} from './users.dto';

const userView = {
  id: true,
  username: true,
  fullNameAr: true, fullNameEn: true,
  preferredLanguage: true,
  phone: true,
  isActive: true,
  isSuperAdmin: true,
  mustChangePassword: true,
  lastLoginAt: true,
  lockedUntil: true,
  createdAt: true,
  userRoles: {
    select: {
      id: true,
      scopeType: true,
      factoryId: true,
      warehouseId: true,
      role: { select: { id: true, code: true, nameAr: true, nameEn: true } },
      factory: { select: { id: true, code: true, nameAr: true, nameEn: true } },
      warehouse: { select: { id: true, code: true, nameAr: true, nameEn: true } },
    },
  },
} satisfies Prisma.UserSelect;

/** What goes into audit before/after: the user without secrets (redaction is a second net). */
const auditView = {
  id: true,
  username: true,
  fullNameAr: true, fullNameEn: true,
  preferredLanguage: true,
  phone: true,
  isActive: true,
  isSuperAdmin: true,
  mustChangePassword: true,
} satisfies Prisma.UserSelect;

const SELF = { code: 'CANNOT_EDIT_SELF', message: 'مينفعش تعدّل على نفسك' };

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly perms: PermissionService,
    private readonly ctx: RequestContext,
  ) {}

  async list(q: ListUsersDto) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 50;
    const search = q.search?.trim();
    const where: Prisma.UserWhereInput = {
      isActive: q.active,
      ...(search
        ? {
            OR: [
              { fullNameAr: { contains: search, mode: 'insensitive' } },
              { fullNameEn: { contains: search, mode: 'insensitive' } },
              { username: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(q.roleId || q.factoryId
        ? {
            userRoles: {
              some: {
                roleId: q.roleId,
                ...(q.factoryId
                  ? { OR: [{ factoryId: q.factoryId }, { scopeType: 'ALL' as const }] }
                  : {}),
              },
            },
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        select: userView,
        orderBy: { fullNameAr: 'asc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.user.count({ where }),
    ]);
    return { items, total, page, pageSize };
  }

  async get(id: string) {
    const user = await this.prisma.user.findUnique({ where: { id }, select: userView });
    if (!user) throw new NotFoundException();
    return user;
  }

  async create(dto: CreateUserDto) {
    const passwordHash = await hashPassword(dto.temporaryPassword);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            username: dto.username,
            fullNameAr: dto.fullNameAr,
            fullNameEn: dto.fullNameEn,
            phone: dto.phone ?? null,
            passwordHash,
            mustChangePassword: true,
          },
          select: userView,
        });
        await this.audit.record(tx, {
          action: 'users.create',
          entityType: 'User',
          entityId: user.id,
          after: await tx.user.findUnique({ where: { id: user.id }, select: auditView }),
        });
        return user;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException({
          code: 'USERNAME_TAKEN',
          message: 'اسم المستخدم مستخدم قبل كده',
        });
      }
      throw e;
    }
  }

  async update(id: string, dto: UpdateUserDto) {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.mustFind(tx, id);
      await tx.user.update({ where: { id }, data: { fullNameAr: dto.fullNameAr, fullNameEn: dto.fullNameEn, phone: dto.phone } });
      const after = await tx.user.findUniqueOrThrow({ where: { id }, select: auditView });
      await this.audit.record(tx, {
        action: 'users.update',
        entityType: 'User',
        entityId: id,
        before,
        after,
      });
      return this.getWith(tx, id);
    });
  }

  async setActive(id: string, active: boolean) {
    const result = await this.prisma.$transaction(async (tx) => {
      const before = await this.mustFind(tx, id);
      if (!active && before.isSuperAdmin) {
        throw new ForbiddenException({
          code: 'SUPER_ADMIN_PROTECTED',
          message: 'مينفعش توقف المالك',
        });
      }
      if (!active && id === this.ctx.userId) throw new ForbiddenException(SELF);
      await tx.user.update({ where: { id }, data: { isActive: active } });
      // A deactivated user loses every session immediately.
      if (!active) await this.auth.revokeAllSessions(id, 'user_deactivated', tx);
      await this.audit.record(tx, {
        action: active ? 'users.activate' : 'users.deactivate',
        entityType: 'User',
        entityId: id,
        before,
        after: { ...before, isActive: active },
      });
      return this.getWith(tx, id);
    });
    await this.perms.invalidate(id);
    return result;
  }

  async resetPassword(id: string, dto: ResetPasswordDto) {
    const passwordHash = await hashPassword(dto.temporaryPassword);
    await this.prisma.$transaction(async (tx) => {
      const before = await this.mustFind(tx, id);
      await tx.user.update({
        where: { id },
        data: { passwordHash, mustChangePassword: true, failedLoginCount: 0, lockedUntil: null },
      });
      await this.auth.revokeAllSessions(id, 'password_reset', tx);
      await this.audit.record(tx, {
        action: 'users.reset_password',
        entityType: 'User',
        entityId: id,
        before: { mustChangePassword: before.mustChangePassword, passwordReset: false },
        after: { mustChangePassword: true, passwordReset: true },
      });
    });
  }

  async revokeSessions(id: string) {
    return this.prisma.$transaction(async (tx) => {
      await this.mustFind(tx, id);
      const count = await this.auth.revokeAllSessions(id, 'admin', tx);
      await this.audit.record(tx, {
        action: 'users.revoke_sessions',
        entityType: 'User',
        entityId: id,
        before: { activeSessions: count },
        after: { activeSessions: 0 },
      });
      return { revoked: count };
    });
  }

  async assignRole(id: string, dto: AssignRoleDto) {
    if (id === this.ctx.userId) throw new ForbiddenException(SELF);
    const row = await this.prisma.$transaction(async (tx) => {
      await this.mustFind(tx, id);
      const role = await tx.role.findUnique({ where: { id: dto.roleId } });
      if (!role)
        throw new NotFoundException({ code: 'ROLE_NOT_FOUND', message: 'الدور غير موجود' });
      const scope = await this.scopeColumns(tx, dto);
      const exists = await tx.userRole.findFirst({
        where: { userId: id, roleId: dto.roleId, scopeType: dto.scopeType, ...scope },
      });
      if (exists)
        throw new ConflictException({
          code: 'ROLE_ALREADY_ASSIGNED',
          message: 'الدور ده متسجل للمستخدم بنفس النطاق',
        });
      const created = await tx.userRole.create({
        data: { userId: id, roleId: dto.roleId, scopeType: dto.scopeType, ...scope },
        include: { role: { select: { code: true, nameAr: true, nameEn: true } } },
      });
      await this.audit.record(tx, {
        action: 'users.role_assign',
        entityType: 'UserRole',
        entityId: created.id,
        factoryId: scope.factoryId,
        before: null,
        after: {
          userId: id,
          role: created.role.code,
          scopeType: dto.scopeType,
          factoryId: scope.factoryId,
          warehouseId: scope.warehouseId,
        },
      });
      return created;
    });
    await this.perms.invalidate(id);
    return row;
  }

  async removeRole(id: string, userRoleId: string) {
    if (id === this.ctx.userId) throw new ForbiddenException(SELF);
    await this.prisma.$transaction(async (tx) => {
      const row = await tx.userRole.findFirst({
        where: { id: userRoleId, userId: id },
        include: { role: { select: { code: true } } },
      });
      if (!row) throw new NotFoundException();
      await tx.userRole.delete({ where: { id: userRoleId } });
      await this.audit.record(tx, {
        action: 'users.role_remove',
        entityType: 'UserRole',
        entityId: userRoleId,
        factoryId: row.factoryId,
        before: {
          userId: id,
          role: row.role.code,
          scopeType: row.scopeType,
          factoryId: row.factoryId,
          warehouseId: row.warehouseId,
        },
        after: null,
      });
    });
    await this.perms.invalidate(id);
  }

  private async scopeColumns(tx: Prisma.TransactionClient, dto: AssignRoleDto) {
    if (dto.scopeType === 'ALL') return { factoryId: null, warehouseId: null };
    if (dto.scopeType === 'FACTORY') {
      const f = await tx.factory.findUnique({ where: { id: dto.factoryId! } });
      if (!f)
        throw new BadRequestException({ code: 'FACTORY_NOT_FOUND', message: 'المصنع غير موجود' });
      return { factoryId: f.id, warehouseId: null };
    }
    const w = await tx.warehouse.findUnique({ where: { id: dto.warehouseId! } });
    if (!w)
      throw new BadRequestException({ code: 'WAREHOUSE_NOT_FOUND', message: 'المخزن غير موجود' });
    return { factoryId: w.factoryId, warehouseId: w.id };
  }

  private async mustFind(tx: Prisma.TransactionClient, id: string) {
    const user = await tx.user.findUnique({ where: { id }, select: auditView });
    if (!user) throw new NotFoundException();
    return user;
  }

  private getWith(tx: Prisma.TransactionClient, id: string) {
    return tx.user.findUniqueOrThrow({ where: { id }, select: userView });
  }
}
