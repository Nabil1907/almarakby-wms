import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { TransactionManager } from '../../prisma/transaction-manager';

export interface IntegrityDifference {
  kind: 'BALANCE' | 'ROLL' | 'LAYER' | 'TRANSIT';
  itemId: string;
  warehouseId: string | null;
  ownerCustomerId: string | null;
  rollId?: string;
  rollCode?: string;
  layerId?: string;
  documentId?: string;
  stored: string;
  expected: string;
}

export interface IntegrityResult {
  checkedAt: string;
  warehouseId: string | null;
  ok: boolean;
  differences: IntegrityDifference[];
}

type Row = Record<string, unknown>;
const s = (v: unknown) =>
  v === null || v === undefined ? '0' : new Prisma.Decimal(String(v)).toString();

/**
 * Recomputes everything from the ledger and compares with what is stored. There is no "fix": a
 * difference means a bug, so it is reported and investigated, never overwritten.
 *
 *  - balances: sum of movements per (item, warehouse, owner)
 *  - rolls: sum of the roll's movements, leaving out transfers (they move a roll, they do not change its length)
 *  - layers: sum of the movements that point at the layer
 *  - transit (whole-company runs only): sent minus arrived per document and item equals the open transit lots
 */
@Injectable()
export class StockIntegrityService {
  private readonly logger = new Logger(StockIntegrityService.name);

  constructor(
    private readonly tx: TransactionManager,
    private readonly audit: AuditService,
  ) {}

  async check(warehouseId?: string | null): Promise<IntegrityResult> {
    const wh = warehouseId ?? null;
    const whMv = wh ? Prisma.sql`AND warehouse_id = ${wh}::uuid` : Prisma.empty;
    const whSt = wh ? Prisma.sql`WHERE warehouse_id = ${wh}::uuid` : Prisma.empty;
    const diffs: IntegrityDifference[] = [];

    const balances = await this.tx.client.$queryRaw<Row[]>`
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
    for (const r of balances)
      diffs.push({
        kind: 'BALANCE',
        itemId: r.item_id as string,
        warehouseId: r.warehouse_id as string,
        ownerCustomerId: (r.owner_customer_id as string) ?? null,
        stored: s(r.stored),
        expected: s(r.expected),
      });

    const whRoll = wh ? Prisma.sql`AND r.warehouse_id = ${wh}::uuid` : Prisma.empty;
    const rolls = await this.tx.client.$queryRaw<Row[]>`
      SELECT r.id, r.code, r.item_id, r.warehouse_id, r.owner_customer_id, r.remaining_length AS stored, coalesce(x.q, 0) AS expected
      FROM rolls r
      LEFT JOIN (
        SELECT m.roll_id, sum(m.qty) AS q
        FROM stock_movements m
        LEFT JOIN stock_movements o ON o.id = m.reverses_movement_id
        WHERE m.roll_id IS NOT NULL AND coalesce(o.movement_type, m.movement_type) NOT IN ('TRANSFER_OUT', 'TRANSFER_IN')
        GROUP BY m.roll_id
      ) x ON x.roll_id = r.id
      WHERE r.remaining_length <> coalesce(x.q, 0) ${whRoll}
      ORDER BY r.code`;
    for (const r of rolls)
      diffs.push({
        kind: 'ROLL',
        itemId: r.item_id as string,
        warehouseId: r.warehouse_id as string,
        ownerCustomerId: (r.owner_customer_id as string) ?? null,
        rollId: r.id as string,
        rollCode: r.code as string,
        stored: s(r.stored),
        expected: s(r.expected),
      });

    const whLayer = wh ? Prisma.sql`AND l.warehouse_id = ${wh}::uuid` : Prisma.empty;
    const layers = await this.tx.client.$queryRaw<Row[]>`
      SELECT l.id, l.item_id, l.warehouse_id, l.owner_customer_id, l.qty_remaining AS stored, coalesce(x.q, 0) AS expected
      FROM cost_layers l
      LEFT JOIN (SELECT cost_layer_id, sum(qty) AS q FROM stock_movements WHERE cost_layer_id IS NOT NULL GROUP BY 1) x ON x.cost_layer_id = l.id
      WHERE l.qty_remaining <> coalesce(x.q, 0) ${whLayer}
      ORDER BY l.created_at, l.id`;
    for (const r of layers)
      diffs.push({
        kind: 'LAYER',
        itemId: r.item_id as string,
        warehouseId: r.warehouse_id as string,
        ownerCustomerId: (r.owner_customer_id as string) ?? null,
        layerId: r.id as string,
        stored: s(r.stored),
        expected: s(r.expected),
      });

    if (!wh) {
      const transit = await this.tx.client.$queryRaw<Row[]>`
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
      for (const r of transit)
        diffs.push({
          kind: 'TRANSIT',
          itemId: r.item_id as string,
          warehouseId: null,
          ownerCustomerId: (r.owner_customer_id as string) ?? null,
          documentId: r.document_id as string,
          stored: s(r.stored),
          expected: s(r.expected),
        });
    }
    return {
      checkedAt: new Date().toISOString(),
      warehouseId: wh,
      ok: diffs.length === 0,
      differences: diffs,
    };
  }

  /**
   * The nightly job: check everything; on differences write an audit row and notify everyone who holds
   * `stock.integrity`. Callable directly (tests) or from the BullMQ worker.
   */
  async runNightly(): Promise<IntegrityResult> {
    const result = await this.check();
    if (result.ok) return result;
    this.logger.error(`Stock integrity: ${result.differences.length} difference(s)`);
    await this.audit.recordStandalone({
      action: 'stock.integrity_failed',
      entityType: 'StockIntegrity',
      entityId: result.checkedAt,
      result: 'FAILED',
      before: null,
      after: { count: result.differences.length, differences: result.differences.slice(0, 50) },
    });
    const now = new Date();
    const users = await this.tx.client.user.findMany({
      where: {
        isActive: true,
        OR: [
          { isSuperAdmin: true },
          {
            userRoles: {
              some: {
                role: {
                  isActive: true,
                  rolePermissions: { some: { permissionKey: 'stock.integrity' } },
                },
              },
            },
          },
          {
            permissionOverrides: {
              some: {
                permissionKey: 'stock.integrity',
                effect: 'ALLOW',
                revokedAt: null,
                OR: [{ validTo: null }, { validTo: { gt: now } }],
              },
            },
          },
        ],
      },
      select: { id: true },
    });
    if (users.length)
      await this.tx.client.notification.createMany({
        data: users.map((u) => ({
          userId: u.id,
          type: 'stock.integrity_failed',
          channel: 'IN_APP' as const,
          payload: {
            count: result.differences.length,
            checkedAt: result.checkedAt,
            sample: result.differences.slice(0, 5),
          } as unknown as Prisma.InputJsonValue,
        })),
      });
    return result;
  }
}
