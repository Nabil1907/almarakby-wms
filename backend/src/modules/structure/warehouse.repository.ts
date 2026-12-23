import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';

@Injectable()
export class WarehouseRepository extends BaseRepository {
  findById(id: string) {
    return this.db.warehouse.findUnique({ where: { id } });
  }

  getById(id: string) {
    return this.db.warehouse.findUniqueOrThrow({ where: { id } });
  }

  findByCode(code: string) {
    return this.db.warehouse.findUnique({ where: { code } });
  }

  findByCodes(codes: string[]) {
    return this.db.warehouse.findMany({
      where: { code: { in: codes } },
      select: { id: true, code: true, factoryId: true, isActive: true },
    });
  }

  /** Every warehouse, with just enough to check the caller's scope. */
  findAllForScope() {
    return this.db.warehouse.findMany({ select: { id: true, code: true, factoryId: true } });
  }

  findActive() {
    return this.db.warehouse.findMany({ where: { isActive: true }, orderBy: { code: 'asc' } });
  }

  countActiveInFactory(factoryId: string) {
    return this.db.warehouse.count({ where: { factoryId, isActive: true } });
  }

  create(data: Prisma.WarehouseUncheckedCreateInput) {
    return this.db.warehouse.create({ data });
  }

  update(id: string, data: Prisma.WarehouseUncheckedUpdateInput) {
    return this.db.warehouse.update({ where: { id }, data });
  }

  /** Active ones for the scope pickers: names only. */
  findActiveNames() {
    return this.db.warehouse.findMany({
      where: { isActive: true },
      select: { id: true, code: true, nameAr: true, nameEn: true, factoryId: true },
      orderBy: { code: 'asc' },
    });
  }

  findWithFactory(id: string) {
    return this.db.warehouse.findUnique({ where: { id }, include: { factory: true } });
  }

  /** Every warehouse with its factory's names, for the scope a stock screen works in. */
  findAllWithFactory() {
    return this.db.warehouse.findMany({
      select: {
        id: true,
        code: true,
        nameAr: true,
        nameEn: true,
        kind: true,
        factoryId: true,
        isActive: true,
        liveFrom: true,
        isDamaged: true,
        factory: { select: { id: true, code: true, nameAr: true, nameEn: true } },
      },
      orderBy: { code: 'asc' },
    });
  }

  setLiveFrom(id: string, liveFrom: Date | null) {
    return this.db.warehouse.update({ where: { id }, data: { liveFrom } });
  }

  /** The factory's work-in-progress warehouse, if it has one. */
  findWipOfFactory(factoryId: string) {
    return this.db.warehouse.findFirst({ where: { factoryId, kind: 'WIP' } });
  }
}
