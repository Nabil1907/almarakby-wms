import { Injectable } from '@nestjs/common';
import type { CostLayer, Prisma } from '@prisma/client';
import type { BalanceKey } from './stock.types';
import { BaseRepository } from '../../prisma/base.repository';

@Injectable()
export class CostLayerRepository extends BaseRepository {
  /** Open layers of a key, oldest first, locked. */
  async lockOpen(k: BalanceKey): Promise<CostLayer[]> {
    const rows = await this.db.$queryRaw<{ id: string }[]>`
      SELECT id FROM cost_layers
      WHERE item_id = ${k.itemId}::uuid AND warehouse_id = ${k.warehouseId}::uuid
        AND owner_customer_id IS NOT DISTINCT FROM ${k.ownerCustomerId}::uuid AND qty_remaining > 0
      ORDER BY created_at, source_movement_id, id
      FOR UPDATE`;
    if (rows.length === 0) return [];
    return this.db.costLayer.findMany({
      where: { id: { in: rows.map((r) => r.id) } },
      orderBy: [{ createdAt: 'asc' }, { sourceMovementId: 'asc' }, { id: 'asc' }],
    });
  }

  /** Locks these layers in the engine's global order and returns them by id. */
  async lockByIds(ids: string[]): Promise<Map<string, CostLayer>> {
    if (ids.length === 0) return new Map();
    await this.db
      .$queryRaw`SELECT id FROM cost_layers WHERE id = ANY(${ids}::uuid[]) ORDER BY item_id, warehouse_id, owner_customer_id NULLS FIRST, created_at, source_movement_id, id FOR UPDATE`;
    const layers = await this.db.costLayer.findMany({ where: { id: { in: ids } } });
    return new Map(layers.map((l) => [l.id, l]));
  }

  findNewest(k: BalanceKey) {
    return this.db.costLayer.findFirst({
      where: { itemId: k.itemId, warehouseId: k.warehouseId, ownerCustomerId: k.ownerCustomerId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  create(data: Prisma.CostLayerUncheckedCreateInput) {
    return this.db.costLayer.create({ data });
  }

  linkToMovement(id: string, sourceMovementId: bigint) {
    return this.db.costLayer.update({ where: { id }, data: { sourceMovementId } });
  }

  async saveRemaining(id: string, qtyRemaining: string): Promise<void> {
    await this.db.costLayer.update({ where: { id }, data: { qtyRemaining } });
  }

  /** The layers a document created for an item, in the order they were made. */
  findCreatedBy(sourceDocumentId: string, itemId: string) {
    return this.db.costLayer.findMany({
      where: { sourceDocumentId, itemId },
      orderBy: { sourceMovementId: 'asc' },
    });
  }

  /** Layers made when customers returned goods that were sold from these. */
  findReturnedTo(originLayerIds: string[]) {
    return this.db.costLayer.findMany({
      where: { originLayerId: { in: originLayerIds } },
      select: { id: true },
    });
  }

  async setCost(ids: string[], unitCostEgp: string | null): Promise<number> {
    const r = await this.db.costLayer.updateMany({
      where: { id: { in: ids } },
      data: { unitCostEgp },
    });
    return r.count;
  }

  /** Prices the layers a receipt created; returns how many. */
  async setCostOfReceipt(
    sourceDocumentId: string,
    itemId: string,
    unitCostEgp: string | null,
  ): Promise<number> {
    const r = await this.db.costLayer.updateMany({
      where: { sourceDocumentId, itemId },
      data: { unitCostEgp },
    });
    return r.count;
  }

  /** The company's own open layers in these warehouses, for the stock value. */
  findOpenCompanyValues(warehouseIds: string[]) {
    return this.db.costLayer.findMany({
      where: { warehouseId: { in: warehouseIds }, ownerCustomerId: null, qtyRemaining: { gt: 0 } },
      select: { itemId: true, warehouseId: true, qtyRemaining: true, unitCostEgp: true },
    });
  }

  findOpenByItems(itemIds: string[], warehouseIds: string[], companyOnly: boolean) {
    return this.db.costLayer.findMany({
      where: {
        warehouseId: { in: warehouseIds },
        itemId: { in: itemIds },
        qtyRemaining: { gt: 0 },
        ...(companyOnly ? { ownerCustomerId: null } : {}),
      },
      select: {
        itemId: true,
        warehouseId: true,
        qtyRemaining: true,
        unitCostEgp: true,
        ownerCustomerId: true,
      },
    });
  }
}
