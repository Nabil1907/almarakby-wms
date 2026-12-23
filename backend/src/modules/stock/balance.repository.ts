import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { BalanceKey } from './stock.types';
import { BaseRepository } from '../../prisma/base.repository';

@Injectable()
export class BalanceRepository extends BaseRepository {
  /**
   * Locks the balance row of the key, creating it at zero on first use. Lock several keys in `cmpKey` order
   * (see `lockBalances`), so two documents never wait for each other in opposite orders.
   */
  async lock(k: BalanceKey): Promise<{ id: string; qty: Prisma.Decimal }> {
    await this.db.$executeRaw`
      INSERT INTO stock_balances (id, item_id, warehouse_id, owner_customer_id, qty, updated_at)
      VALUES (gen_random_uuid(), ${k.itemId}::uuid, ${k.warehouseId}::uuid, ${k.ownerCustomerId}::uuid, 0, now())
      ON CONFLICT ON CONSTRAINT stock_balances_item_wh_owner_key DO NOTHING`;
    const rows = await this.db.$queryRaw<{ id: string; qty: Prisma.Decimal }[]>`
      SELECT id, qty FROM stock_balances
      WHERE item_id = ${k.itemId}::uuid AND warehouse_id = ${k.warehouseId}::uuid
        AND owner_customer_id IS NOT DISTINCT FROM ${k.ownerCustomerId}::uuid
      FOR UPDATE`;
    return rows[0];
  }

  async saveQty(id: string, qty: string): Promise<void> {
    await this.db.stockBalance.update({ where: { id }, data: { qty } });
  }

  /** `companyOnly` leaves customer material out. */
  findByItems(itemIds: string[], warehouseIds: string[], companyOnly: boolean) {
    return this.db.stockBalance.findMany({
      where: {
        warehouseId: { in: warehouseIds },
        itemId: { in: itemIds },
        ...(companyOnly ? { ownerCustomerId: null } : {}),
      },
    });
  }

  findOfItemWithOwner(itemId: string, warehouseIds: string[]) {
    return this.db.stockBalance.findMany({
      where: { itemId, warehouseId: { in: warehouseIds } },
      include: { ownerCustomer: { select: { id: true, nameAr: true, nameEn: true } } },
    });
  }

  /** Quantity on hand per item in one warehouse; an item with no balance row is absent. */
  async sumOnHandByItem(itemIds: string[], warehouseId: string): Promise<Map<string, number>> {
    const rows = await this.db.stockBalance.groupBy({
      by: ['itemId'],
      where: { itemId: { in: itemIds }, warehouseId },
      _sum: { qty: true },
    });
    return new Map(rows.map((b) => [b.itemId, Number(b._sum.qty ?? 0)]));
  }
}
