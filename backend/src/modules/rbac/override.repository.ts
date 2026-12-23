import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';

const view = {
  id: true,
  permissionKey: true,
  effect: true,
  scopeType: true,
  factoryId: true,
  warehouseId: true,
  validFrom: true,
  validTo: true,
  reason: true,
  createdAt: true,
  revokedAt: true,
  delegationId: true,
  createdBy: { select: { id: true, fullNameAr: true, fullNameEn: true } },
  revokedBy: { select: { id: true, fullNameAr: true, fullNameEn: true } },
  factory: { select: { code: true, nameAr: true, nameEn: true } },
  warehouse: { select: { code: true, nameAr: true, nameEn: true } },
  permission: { select: { nameAr: true, nameEn: true } },
} satisfies Prisma.UserPermissionOverrideSelect;

@Injectable()
export class OverrideRepository extends BaseRepository {
  findAllOfUser(userId: string) {
    return this.db.userPermissionOverride.findMany({
      where: { userId },
      select: view,
      orderBy: { createdAt: 'desc' },
    });
  }

  findById(id: string) {
    return this.db.userPermissionOverride.findUnique({ where: { id } });
  }

  /** Not revoked and not over yet (running or upcoming), with who delegated it. */
  findOpenOfUser(userId: string, now: Date) {
    return this.db.userPermissionOverride.findMany({
      where: { userId, revokedAt: null, OR: [{ validTo: null }, { validTo: { gt: now } }] },
      include: {
        delegation: {
          select: { fromUser: { select: { id: true, fullNameAr: true, fullNameEn: true } } },
        },
      },
    });
  }

  create(data: Prisma.UserPermissionOverrideUncheckedCreateInput) {
    return this.db.userPermissionOverride.create({ data, select: view });
  }

  async createMany(data: Prisma.UserPermissionOverrideCreateManyInput[]): Promise<void> {
    await this.db.userPermissionOverride.createMany({ data });
  }

  /** Nothing is deleted: revoking closes the window and records who did it. */
  revoke(id: string, byUserId: string, at: Date) {
    return this.db.userPermissionOverride.update({
      where: { id },
      data: { revokedAt: at, revokedById: byUserId, validTo: at },
      select: view,
    });
  }

  async revokeByDelegation(delegationId: string, byUserId: string, at: Date): Promise<void> {
    await this.db.userPermissionOverride.updateMany({
      where: { delegationId, revokedAt: null },
      data: { revokedAt: at, revokedById: byUserId, validTo: at },
    });
  }
}
