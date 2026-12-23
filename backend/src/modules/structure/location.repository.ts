import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';

@Injectable()
export class LocationRepository extends BaseRepository {
  findWithWarehouse(id: string) {
    return this.db.location.findUnique({ where: { id }, include: { warehouse: true } });
  }

  findByCode(warehouseId: string, code: string) {
    return this.db.location.findUnique({
      where: { warehouseId_code: { warehouseId, code } },
    });
  }

  findByCodes(warehouseId: string, codes: string[]) {
    return this.db.location.findMany({
      where: { warehouseId, code: { in: codes } },
      select: { id: true, code: true, isActive: true },
    });
  }

  findByIdsWithWarehouse(ids: string[]) {
    return this.db.location.findMany({
      where: { id: { in: ids } },
      include: {
        warehouse: { select: { id: true, code: true, factoryId: true, isActive: true } },
      },
      orderBy: { code: 'asc' },
    });
  }

  create(data: Prisma.LocationUncheckedCreateInput) {
    return this.db.location.create({ data });
  }

  update(id: string, data: Prisma.LocationUncheckedUpdateInput) {
    return this.db.location.update({ where: { id }, data });
  }
}
