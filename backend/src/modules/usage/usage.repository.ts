import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';

export type UsageEntity =
  | 'category'
  | 'itemBase'
  | 'item'
  | 'warehouse'
  | 'location'
  | 'customer'
  | 'supplier'
  | 'workshop';

@Injectable()
export class UsageRepository extends BaseRepository {
  async isUsed(entity: UsageEntity, id: string): Promise<boolean> {
    const anyOf = async (...counts: Promise<number>[]) =>
      (await Promise.all(counts)).some((n) => n > 0);
    switch (entity) {
      case 'item':
        return anyOf(
          this.db.stockMovement.count({ where: { itemId: id } }),
          this.db.roll.count({ where: { itemId: id } }),
          this.db.documentLine.count({ where: { itemId: id } }),
        );
      case 'itemBase':
        return this.isUsedWhere({ baseId: id });
      case 'category':
        return this.isUsedWhere({ base: { categoryId: id } });
      case 'warehouse':
        return anyOf(
          this.db.stockMovement.count({ where: { warehouseId: id } }),
          this.db.roll.count({ where: { warehouseId: id } }),
          this.db.document.count({ where: { OR: [{ warehouseId: id }, { toWarehouseId: id }] } }),
        );
      case 'location':
        return this.db.roll.count({ where: { locationId: id } }).then((n) => n > 0);
      case 'customer':
        return anyOf(
          this.db.document.count({ where: { customerId: id } }),
          this.db.roll.count({ where: { ownerCustomerId: id } }),
          this.db.stockMovement.count({ where: { ownerCustomerId: id } }),
        );
      case 'supplier':
        return this.db.document.count({ where: { supplierId: id } }).then((n) => n > 0);
      case 'workshop':
        return this.db.document.count({ where: { workshopId: id } }).then((n) => n > 0);
    }
  }

  private async isUsedWhere(itemWhere: Prisma.ItemWhereInput): Promise<boolean> {
    const counts = await Promise.all([
      this.db.stockMovement.count({ where: { item: itemWhere } }),
      this.db.roll.count({ where: { item: itemWhere } }),
      this.db.documentLine.count({ where: { item: itemWhere } }),
    ]);
    return counts.some((n) => n > 0);
  }
}
