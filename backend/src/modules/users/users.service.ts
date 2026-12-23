import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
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
import { isUniqueViolation } from '../../prisma/errors';
import { resolveScope } from '../rbac/scope.util';
import { UserRepository } from './user.repository';
import { UserRoleRepository } from './user-role.repository';
import { RoleRepository } from '../rbac/role.repository';
import { FactoryRepository } from '../structure/factory.repository';
import { WarehouseRepository } from '../structure/warehouse.repository';

const SELF = { code: 'CANNOT_EDIT_SELF', message: 'مينفعش تعدّل على نفسك' };

@Injectable()
export class UsersService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly users: UserRepository,
    private readonly userRoles: UserRoleRepository,
    private readonly roles: RoleRepository,
    private readonly factories: FactoryRepository,
    private readonly warehouses: WarehouseRepository,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly perms: PermissionService,
    private readonly ctx: RequestContext,
  ) {}

  async list(q: ListUsersDto) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 50;
    const { items, total } = await this.users.findPage(q, page, pageSize);
    return { items, total, page, pageSize };
  }

  async get(id: string) {
    const user = await this.users.findWithRoles(id);
    if (!user) throw new NotFoundException();
    return user;
  }

  async create(dto: CreateUserDto) {
    const passwordHash = await hashPassword(dto.temporaryPassword);
    try {
      return await this.tx.run(async () => {
        const user = await this.users.create({
          username: dto.username,
          fullNameAr: dto.fullNameAr,
          fullNameEn: dto.fullNameEn,
          phone: dto.phone ?? null,
          passwordHash,
        });
        await this.audit.record({
          action: 'users.create',
          entityType: 'User',
          entityId: user.id,
          after: await this.users.findForAudit(user.id),
        });
        return user;
      });
    } catch (e) {
      if (isUniqueViolation(e)) {
        throw new ConflictException({
          code: 'USERNAME_TAKEN',
          message: 'اسم المستخدم مستخدم قبل كده',
        });
      }
      throw e;
    }
  }

  async update(id: string, dto: UpdateUserDto) {
    return this.tx.run(async () => {
      const before = await this.mustFind(id);
      await this.users.updateProfile(id, {
        fullNameAr: dto.fullNameAr,
        fullNameEn: dto.fullNameEn,
        phone: dto.phone,
      });
      const after = await this.users.getForAudit(id);
      await this.audit.record({
        action: 'users.update',
        entityType: 'User',
        entityId: id,
        before,
        after,
      });
      return this.getWith(id);
    });
  }

  async setActive(id: string, active: boolean) {
    const result = await this.tx.run(async () => {
      const before = await this.mustFind(id);
      if (!active && before.isSuperAdmin) {
        throw new ForbiddenException({
          code: 'SUPER_ADMIN_PROTECTED',
          message: 'مينفعش توقف مدير النظام',
        });
      }
      if (!active && id === this.ctx.userId) throw new ForbiddenException(SELF);
      await this.users.setActive(id, active);
      // A deactivated user loses every session immediately.
      if (!active) await this.auth.revokeAllSessions(id, 'user_deactivated');
      await this.audit.record({
        action: active ? 'users.activate' : 'users.deactivate',
        entityType: 'User',
        entityId: id,
        before,
        after: { ...before, isActive: active },
      });
      return this.getWith(id);
    });
    await this.perms.invalidate(id);
    return result;
  }

  async resetPassword(id: string, dto: ResetPasswordDto) {
    const passwordHash = await hashPassword(dto.temporaryPassword);
    await this.tx.run(async () => {
      const before = await this.mustFind(id);
      await this.users.setTemporaryPassword(id, passwordHash);
      await this.auth.revokeAllSessions(id, 'password_reset');
      await this.audit.record({
        action: 'users.reset_password',
        entityType: 'User',
        entityId: id,
        before: { mustChangePassword: before.mustChangePassword, passwordReset: false },
        after: { mustChangePassword: true, passwordReset: true },
      });
    });
  }

  async revokeSessions(id: string) {
    return this.tx.run(async () => {
      await this.mustFind(id);
      const count = await this.auth.revokeAllSessions(id, 'admin');
      await this.audit.record({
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
    const row = await this.tx.run(async () => {
      await this.mustFind(id);
      const role = await this.roles.findById(dto.roleId);
      if (!role)
        throw new NotFoundException({ code: 'ROLE_NOT_FOUND', message: 'الدور غير موجود' });
      const scope = await resolveScope(
        { factories: this.factories, warehouses: this.warehouses },
        dto,
      );
      const assignment = { userId: id, roleId: dto.roleId, scopeType: dto.scopeType, ...scope };
      const exists = await this.userRoles.findSameAssignment(assignment);
      if (exists)
        throw new ConflictException({
          code: 'ROLE_ALREADY_ASSIGNED',
          message: 'الدور ده متسجل للمستخدم بنفس النطاق',
        });
      const created = await this.userRoles.assign(assignment);
      await this.audit.record({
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
    await this.tx.run(async () => {
      const row = await this.userRoles.findOfUser(userRoleId, id);
      if (!row) throw new NotFoundException();
      await this.userRoles.delete(userRoleId);
      await this.audit.record({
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

  private async mustFind(id: string) {
    const user = await this.users.findForAudit(id);
    if (!user) throw new NotFoundException();
    return user;
  }

  private getWith(id: string) {
    return this.users.getWithRoles(id);
  }
}
