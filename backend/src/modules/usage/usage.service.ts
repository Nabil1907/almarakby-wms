import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

export type UsageEntity =
  | 'category'
  | 'itemBase'
  | 'item'
  | 'warehouse'
  | 'location'
  | 'customer'
  | 'supplier'
  | 'workshop';

type Db = Prisma.TransactionClient | PrismaService;

/**
 * "Used" = any row in stock_movements, rolls, document_lines or documents points at the record.
 * Fields that would change the meaning of those rows lock once this returns true.
 * Pass the transaction client so the check sees the same snapshot as the write.
 */
@Injectable()
export class UsageService {
  constructor(private readonly prisma: PrismaService) {}

  async isUsed(entity: UsageEntity, id: string, db: Db = this.prisma): Promise<boolean> {
    const anyOf = async (...counts: Promise<number>[]) => (await Promise.all(counts)).some((n) => n > 0);
    switch (entity) {
      case 'item':
        return anyOf(
          db.stockMovement.count({ where: { itemId: id } }),
          db.roll.count({ where: { itemId: id } }),
          db.documentLine.count({ where: { itemId: id } }),
        );
      case 'itemBase':
        return this.isUsedWhere(db, { baseId: id });
      case 'category':
        return this.isUsedWhere(db, { base: { categoryId: id } });
      case 'warehouse':
        return anyOf(
          db.stockMovement.count({ where: { warehouseId: id } }),
          db.roll.count({ where: { warehouseId: id } }),
          db.document.count({ where: { OR: [{ warehouseId: id }, { toWarehouseId: id }] } }),
        );
      case 'location':
        return db.roll.count({ where: { locationId: id } }).then((n) => n > 0);
      case 'customer':
        return anyOf(
          db.document.count({ where: { customerId: id } }),
          db.roll.count({ where: { ownerCustomerId: id } }),
          db.stockMovement.count({ where: { ownerCustomerId: id } }),
        );
      case 'supplier':
        return db.document.count({ where: { supplierId: id } }).then((n) => n > 0);
      case 'workshop':
        return db.document.count({ where: { workshopId: id } }).then((n) => n > 0);
    }
  }

  private async isUsedWhere(db: Db, itemWhere: Prisma.ItemWhereInput): Promise<boolean> {
    const counts = await Promise.all([
      db.stockMovement.count({ where: { item: itemWhere } }),
      db.roll.count({ where: { item: itemWhere } }),
      db.documentLine.count({ where: { item: itemWhere } }),
    ]);
    return counts.some((n) => n > 0);
  }
}
