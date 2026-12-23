import { Injectable } from '@nestjs/common';
import type { CustomerType, Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';

@Injectable()
export class PriceListRepository extends BaseRepository {
  async findPage(f: { itemId?: string; customerType?: CustomerType }, page: number) {
    const where: Prisma.PriceListEntryWhereInput = {
      ...(f.itemId ? { itemId: f.itemId } : {}),
      ...(f.customerType ? { customerType: f.customerType } : {}),
    };
    const [items, total] = await Promise.all([
      this.db.priceListEntry.findMany({
        where,
        include: { item: { include: { base: true } } },
        orderBy: [{ itemId: 'asc' }, { effectiveFrom: 'desc' }],
        skip: (page - 1) * 50,
        take: 50,
      }),
      this.db.priceListEntry.count({ where }),
    ]);
    return { items, total };
  }

  /** Prices are append-only: a new one never overwrites the old row. */
  create(data: Prisma.PriceListEntryUncheckedCreateInput) {
    return this.db.priceListEntry.create({ data });
  }

  /** The latest price that already applies. */
  findCurrent(itemId: string, customerType: CustomerType) {
    return this.db.priceListEntry.findFirst({
      where: { itemId, customerType, effectiveFrom: { lte: new Date() } },
      orderBy: { effectiveFrom: 'desc' },
    });
  }
}
