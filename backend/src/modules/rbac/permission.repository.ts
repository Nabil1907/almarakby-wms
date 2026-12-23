import { Injectable } from '@nestjs/common';
import { BaseRepository } from '../../prisma/base.repository';

@Injectable()
export class PermissionRepository extends BaseRepository {
  /** The user's roles with their permission keys: what the resolver starts from. */
  findUserGrants(userId: string) {
    return this.db.user.findUnique({
      where: { id: userId },
      select: {
        isSuperAdmin: true,
        userRoles: {
          select: {
            scopeType: true,
            factoryId: true,
            warehouseId: true,
            role: {
              select: {
                id: true,
                code: true,
                nameAr: true,
                nameEn: true,
                isActive: true,
                rolePermissions: { select: { permissionKey: true } },
              },
            },
          },
        },
      },
    });
  }

  /** Active factories and warehouses: the scopes a grant can cover. */
  async findActiveScopes() {
    const [factories, warehouses] = await Promise.all([
      this.db.factory.findMany({ where: { isActive: true }, select: { id: true } }),
      this.db.warehouse.findMany({
        where: { isActive: true },
        select: { id: true, factoryId: true },
      }),
    ]);
    return { factories, warehouses };
  }
}
