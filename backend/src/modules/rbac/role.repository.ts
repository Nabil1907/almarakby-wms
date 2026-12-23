import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';

const roleInclude = {
  rolePermissions: { select: { permissionKey: true } },
  _count: { select: { userRoles: true } },
} satisfies Prisma.RoleInclude;

export type RoleWithPermissions = Prisma.RoleGetPayload<{ include: typeof roleInclude }>;

@Injectable()
export class RoleRepository extends BaseRepository {
  findAllWithPermissions() {
    return this.db.role.findMany({ include: roleInclude, orderBy: { code: 'asc' } });
  }

  /** Active roles for pickers: names only. */
  findActiveNames() {
    return this.db.role.findMany({
      where: { isActive: true },
      select: { id: true, code: true, nameAr: true, nameEn: true },
      orderBy: { code: 'asc' },
    });
  }

  findWithPermissions(id: string) {
    return this.db.role.findUnique({ where: { id }, include: roleInclude });
  }

  findById(id: string) {
    return this.db.role.findUnique({ where: { id } });
  }

  createWithPermissions(
    data: Omit<Prisma.RoleUncheckedCreateInput, 'rolePermissions' | 'userRoles'>,
    permissionKeys: string[],
  ) {
    return this.db.role.create({
      data: {
        ...data,
        rolePermissions: { create: permissionKeys.map((permissionKey) => ({ permissionKey })) },
      },
      include: roleInclude,
    });
  }

  update(
    id: string,
    data: { nameAr?: string; nameEn?: string; description?: string | null; isActive?: boolean },
  ) {
    return this.db.role.update({ where: { id }, data, include: roleInclude });
  }

  async addPermissions(roleId: string, keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    await this.db.rolePermission.createMany({
      data: keys.map((permissionKey) => ({ roleId, permissionKey })),
    });
  }

  async removePermissions(roleId: string, keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    await this.db.rolePermission.deleteMany({ where: { roleId, permissionKey: { in: keys } } });
  }

  async deleteWithPermissions(id: string): Promise<void> {
    await this.db.rolePermission.deleteMany({ where: { roleId: id } });
    await this.db.role.delete({ where: { id } });
  }
}
