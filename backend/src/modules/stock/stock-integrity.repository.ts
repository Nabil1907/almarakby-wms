import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';

export interface StockDifferenceRow {
  item_id: string;
  warehouse_id: string;
  owner_customer_id: string | null;
  stored: unknown;
  expected: unknown;
}

@Injectable()
export class StockIntegrityRepository extends BaseRepository {
  /** Balances that are not the sum of their movements. */
  findBalanceDifferences(warehouseId: string | null) {
    const whMv = warehouseId ? Prisma.sql`AND warehouse_id = ${warehouseId}::uuid` : Prisma.empty;
    const whSt = warehouseId ? Prisma.sql`WHERE warehouse_id = ${warehouseId}::uuid` : Prisma.empty;
    return this.db.$queryRaw<StockDifferenceRow[]>`
      WITH led AS (
        SELECT item_id, warehouse_id, owner_customer_id, sum(qty) AS q FROM stock_movements WHERE true ${whMv} GROUP BY 1, 2, 3
      ), st AS (
        SELECT item_id, warehouse_id, owner_customer_id, qty AS q FROM stock_balances ${whSt}
      )
      SELECT coalesce(l.item_id, s.item_id) AS item_id, coalesce(l.warehouse_id, s.warehouse_id) AS warehouse_id,
             coalesce(l.owner_customer_id, s.owner_customer_id) AS owner_customer_id,
             coalesce(l.q, 0) AS expected, coalesce(s.q, 0) AS stored
      FROM led l FULL JOIN st s ON l.item_id = s.item_id AND l.warehouse_id = s.warehouse_id
        AND l.owner_customer_id IS NOT DISTINCT FROM s.owner_customer_id
      WHERE coalesce(l.q, 0) <> coalesce(s.q, 0)
      ORDER BY 1, 2, 3`;
  }

  /**
   * Rolls whose length is not the sum of their movements. A transfer counts only once the roll arrived:
   * then sent minus arrived is what the roll came short by (zero when it all came).
   */
  findRollDifferences(warehouseId: string | null) {
    const whRoll = warehouseId
      ? Prisma.sql`AND r.warehouse_id = ${warehouseId}::uuid`
      : Prisma.empty;
    return this.db.$queryRaw<(StockDifferenceRow & { id: string; code: string })[]>`
      SELECT r.id, r.code, r.item_id, r.warehouse_id, r.owner_customer_id, r.remaining_length AS stored, coalesce(x.q, 0) AS expected
      FROM rolls r
      LEFT JOIN (
        SELECT m.roll_id, sum(m.qty) AS q
        FROM stock_movements m
        LEFT JOIN stock_movements o ON o.id = m.reverses_movement_id
        WHERE m.roll_id IS NOT NULL
          AND (coalesce(o.movement_type, m.movement_type) NOT IN ('TRANSFER_OUT', 'TRANSFER_IN')
            OR EXISTS (SELECT 1 FROM stock_movements a
                       WHERE a.document_id = m.document_id AND a.roll_id = m.roll_id AND a.movement_type = 'TRANSFER_IN'))
        GROUP BY m.roll_id
      ) x ON x.roll_id = r.id
      WHERE r.remaining_length <> coalesce(x.q, 0) ${whRoll}
      ORDER BY r.code`;
  }

  /** Cost layers whose remaining quantity is not the sum of the movements that point at them. */
  findLayerDifferences(warehouseId: string | null) {
    const whLayer = warehouseId
      ? Prisma.sql`AND l.warehouse_id = ${warehouseId}::uuid`
      : Prisma.empty;
    return this.db.$queryRaw<(StockDifferenceRow & { id: string })[]>`
      SELECT l.id, l.item_id, l.warehouse_id, l.owner_customer_id, l.qty_remaining AS stored, coalesce(x.q, 0) AS expected
      FROM cost_layers l
      LEFT JOIN (SELECT cost_layer_id, sum(qty) AS q FROM stock_movements WHERE cost_layer_id IS NOT NULL GROUP BY 1) x ON x.cost_layer_id = l.id
      WHERE l.qty_remaining <> coalesce(x.q, 0) ${whLayer}
      ORDER BY l.created_at, l.id`;
  }

  /** Transfers where sent minus arrived is not what the open transit lots hold. */
  findTransitDifferences() {
    return this.db.$queryRaw<
      (Omit<StockDifferenceRow, 'warehouse_id'> & { document_id: string })[]
    >`
        WITH mv AS (
          SELECT document_id, item_id, owner_customer_id,
                 -sum(qty) AS held
          FROM stock_movements WHERE movement_type IN ('TRANSFER_OUT', 'TRANSFER_IN') AND roll_id IS NULL GROUP BY 1, 2, 3
        ), lots AS (
          SELECT document_id, item_id, owner_customer_id, sum(qty_remaining) AS q FROM transit_lots GROUP BY 1, 2, 3
        )
        SELECT coalesce(mv.document_id, lots.document_id) AS document_id, coalesce(mv.item_id, lots.item_id) AS item_id,
               coalesce(mv.owner_customer_id, lots.owner_customer_id) AS owner_customer_id,
               coalesce(mv.held, 0) AS expected, coalesce(lots.q, 0) AS stored
        FROM mv FULL JOIN lots ON mv.document_id = lots.document_id AND mv.item_id = lots.item_id
          AND mv.owner_customer_id IS NOT DISTINCT FROM lots.owner_customer_id
        WHERE coalesce(mv.held, 0) <> coalesce(lots.q, 0)
        ORDER BY 1, 2`;
  }
}
