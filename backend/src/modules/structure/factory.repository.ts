import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { activeWhere, type ListQuery } from '../../common/list-query';
import { BaseRepository } from '../../prisma/base.repository';

@Injectable()
export class FactoryRepository extends BaseRepository {
  /** Factories → warehouses → locations. */
  findTree(active: ListQuery['active']) {
    const where = activeWhere(active);
    return this.db.factory.findMany({
      where,
      orderBy: { code: 'asc' },
      include: {
        warehouses: {
          where,
          orderBy: { code: 'asc' },
          include: { locations: { where, orderBy: { code: 'asc' } } },
        },
      },
    });
  }

  findById(id: string) {
    return this.db.factory.findUnique({ where: { id } });
  }

  getById(id: string) {
    return this.db.factory.findUniqueOrThrow({ where: { id } });
  }

  findByCode(code: string) {
    return this.db.factory.findUnique({ where: { code } });
  }

  create(data: Prisma.FactoryUncheckedCreateInput) {
    return this.db.factory.create({ data });
  }

  update(id: string, data: Prisma.FactoryUncheckedUpdateInput) {
    return this.db.factory.update({ where: { id }, data });
  }

  /** Active ones for the scope pickers: names only. */
  findActiveNames() {
    return this.db.factory.findMany({
      where: { isActive: true },
      select: { id: true, code: true, nameAr: true, nameEn: true },
      orderBy: { code: 'asc' },
    });
  }

  /** Holds the factory row until the caller's transaction ends: series numbers are taken one at a time. */
  async lockById(id: string) {
    await this.db.$executeRaw`SELECT 1 FROM factories WHERE id = ${id}::uuid FOR UPDATE`;
    return this.db.factory.findUniqueOrThrow({ where: { id } });
  }

  async setSeriesNextNo(id: string, seriesNextNo: number): Promise<void> {
    await this.db.factory.update({ where: { id }, data: { seriesNextNo } });
  }
}
