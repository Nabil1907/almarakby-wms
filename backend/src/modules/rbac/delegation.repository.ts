import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';

const view = {
  id: true,
  validFrom: true,
  validTo: true,
  reason: true,
  createdAt: true,
  revokedAt: true,
  fromUser: { select: { id: true, fullNameAr: true, fullNameEn: true } },
  toUser: { select: { id: true, fullNameAr: true, fullNameEn: true } },
  overrides: {
    select: { permissionKey: true, scopeType: true, factoryId: true, warehouseId: true },
  },
} satisfies Prisma.DelegationSelect;

@Injectable()
export class DelegationRepository extends BaseRepository {
  /** Active and upcoming (not revoked, not yet ended). */
  findOpen() {
    return this.db.delegation.findMany({
      where: { revokedAt: null, validTo: { gt: new Date() } },
      select: view,
      orderBy: { validFrom: 'desc' },
    });
  }

  findWithKeys(id: string) {
    return this.db.delegation.findUnique({
      where: { id },
      include: { overrides: { select: { id: true, permissionKey: true } } },
    });
  }

  getView(id: string) {
    return this.db.delegation.findUniqueOrThrow({ where: { id }, select: view });
  }

  create(data: Prisma.DelegationUncheckedCreateInput) {
    return this.db.delegation.create({ data });
  }

  async revoke(id: string, byUserId: string, at: Date): Promise<void> {
    await this.db.delegation.update({
      where: { id },
      data: { revokedAt: at, revokedById: byUserId },
    });
  }
}
