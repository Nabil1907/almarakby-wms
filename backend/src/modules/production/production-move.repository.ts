import type { StageFlow } from './production-output';
import { Injectable } from '@nestjs/common';
import { Prisma, type ProductionMoveKind, type ProductionPart } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';
import { factoryRecordsIn, type VisibleScope } from '../rbac/visible-scope';

const userName = { id: true, fullNameAr: true, fullNameEn: true } satisfies Prisma.UserSelect;

const moveView = {
  id: true,
  seq: true,
  seriesId: true,
  itemId: true,
  part: true,
  kind: true,
  fromStageId: true,
  toStageId: true,
  supervisorId: true,
  note: true,
  reversesMoveId: true,
  createdAt: true,
  createdById: true,
  supervisor: { select: userName },
  createdBy: { select: userName },
  reversedBy: { select: { id: true } },
  lines: { select: { itemId: true, qty: true } },
} satisfies Prisma.ProductionMoveSelect;

export type MoveRow = Prisma.ProductionMoveGetPayload<{ select: typeof moveView }>;

export interface NewMove {
  seriesId: string;
  itemId: string;
  part: ProductionPart;
  kind: ProductionMoveKind;
  fromStageId: string | null;
  toStageId: string | null;
  supervisorId?: string | null;
  note?: string | null;
  reversesMoveId?: string;
  clientRequestId?: string | null;
  handoverId?: string;
  createdById: string;
  lines: { itemId: string; qty: number }[];
}

/** Pieces of one size in one stage, with the arrival of the oldest of them. */
export interface StageCount {
  seriesId: string;
  /** The style-colour. */
  itemId: string;
  sizeItemId: string;
  size: string;
  part: ProductionPart;
  stageId: string;
  qty: number;
  since: Date;
}

/** Some of the series and models, or everything open that the user may see. */
export type ModelFilter = { scope: VisibleScope } | { seriesId: string; itemId: string };

/** A move counts until it is undone: then neither it nor its reversal says anything about the pieces. */
const EFFECTIVE = Prisma.sql`m.kind <> 'REVERSAL'
  AND NOT EXISTS (SELECT 1 FROM production_moves r WHERE r.reverses_move_id = m.id)`;

const seriesWhere = (f: ModelFilter): Prisma.Sql => {
  if ('seriesId' in f) return Prisma.sql`s.id = ${f.seriesId}::uuid`;
  if (f.scope === 'ALL') return Prisma.sql`NOT s.is_closed`;
  const ids = [...f.scope.factoryIds, ...f.scope.warehouseFactoryIds];
  return Prisma.sql`NOT s.is_closed AND s.factory_id = ANY(${ids}::uuid[])`;
};

/** The production ledger and its balances. Every write holds the series row, so moves of a series queue up. */
@Injectable()
export class ProductionMoveRepository extends BaseRepository {
  /**
   * Held until the transaction ends. One lock for all balances of the series: two people never wait for each other,
   * and the counts read after it cannot change.
   */
  async lockSeries(id: string) {
    await this.db.$queryRaw`SELECT id FROM series WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
    return this.db.series.findUnique({
      where: { id },
      select: { id: true, factoryId: true, no: true, isClosed: true, factory: true },
    });
  }

  // ── writing ──

  /** Adds the move to the ledger and to the balances. Returns the size that is short, or null when all went well. */
  async append({ lines, ...move }: NewMove): Promise<{ id: string } | { shortOf: string }> {
    // One fixed order, whoever moves what.
    const sorted = [...lines].sort((a, b) => a.itemId.localeCompare(b.itemId));
    const { id } = await this.db.productionMove.create({
      data: { ...move, createdAt: new Date(), lines: { createMany: { data: sorted } } },
      select: { id: true },
    });
    for (const { itemId, qty } of sorted) {
      const at = { seriesId: move.seriesId, itemId, part: move.part };
      for (const [stageId, delta] of [
        [move.fromStageId, -qty],
        [move.toStageId, qty],
      ] as const)
        if (stageId && !(await this.change({ ...at, stageId }, delta))) return { shortOf: itemId };
    }
    return { id };
  }

  /** False when that would take the balance below zero. */
  private async change(
    key: { seriesId: string; itemId: string; part: ProductionPart; stageId: string },
    delta: number,
  ): Promise<boolean> {
    if (delta < 0) {
      const { count } = await this.db.productionBalance.updateMany({
        where: { ...key, qty: { gte: -delta } },
        data: { qty: { increment: delta } },
      });
      return count === 1;
    }
    await this.db.productionBalance.upsert({
      where: { seriesId_itemId_part_stageId: key },
      update: { qty: { increment: delta } },
      create: { ...key, qty: delta },
    });
    return true;
  }

  // ── reading one model ──

  findById(id: string) {
    return this.db.productionMove.findUnique({ where: { id }, select: moveView });
  }

  findByRequestId(clientRequestId: string) {
    return this.db.productionMove.findMany({ where: { clientRequestId }, select: moveView });
  }

  /** The whole history of a model in a series, oldest first. */
  findMoves(seriesId: string, itemId: string): Promise<MoveRow[]> {
    return this.db.productionMove.findMany({
      where: { seriesId, itemId },
      select: moveView,
      orderBy: { seq: 'asc' },
    });
  }

  /** The moves into the store that a finished goods receipt stands for, unless they were taken back. */
  findOfReceipt(documentId: string): Promise<MoveRow[]> {
    return this.db.productionMove.findMany({
      where: { kind: 'TO_STORE', reversedBy: null, handover: { documentId } },
      select: moveView,
      orderBy: { seq: 'asc' },
    });
  }

  /** Every piece of a series that is still in a stage, by part. */
  async findPiecesInside(seriesId: string) {
    const rows = await this.db.productionBalance.groupBy({
      by: ['stageId', 'part'],
      where: { seriesId, qty: { gt: 0 } },
      _sum: { qty: true },
      orderBy: { part: 'asc' },
    });
    return rows.map((r) => ({ stageId: r.stageId, part: r.part, qty: r._sum.qty ?? 0 }));
  }

  /** What is in each stage of a model now, per size. */
  findBalances(seriesId: string, itemId: string) {
    return this.db.productionBalance.findMany({
      where: { seriesId, item: { parentItemId: itemId }, qty: { gt: 0 } },
      select: { itemId: true, part: true, stageId: true, qty: true },
    });
  }

  /** Models of the series that started and were not taken back. */
  async findStartedItemIds(seriesId: string): Promise<Set<string>> {
    const rows = await this.db.productionMove.findMany({
      where: { seriesId, kind: 'START', reversedBy: null },
      select: { itemId: true },
    });
    return new Set(rows.map((r) => r.itemId));
  }

  /** Cut and ruined pieces of a series, per size and part. */
  findCutAndWaste(seriesId: string) {
    return this.db.$queryRaw<
      { item_id: string; part: ProductionPart; cut: number; wasted: number }[]
    >`
      SELECT l.item_id, m.part,
             coalesce(sum(l.qty) FILTER (WHERE m.kind IN ('START', 'ADJUST')), 0)::int AS cut,
             coalesce(sum(l.qty) FILTER (WHERE m.kind = 'WASTE'), 0)::int AS wasted
      FROM production_moves m JOIN production_move_lines l ON l.move_id = m.id
      WHERE m.series_id = ${seriesId}::uuid AND ${EFFECTIVE}
      GROUP BY 1, 2`;
  }

  // ── reading the board ──

  /**
   * Pieces in each stage, with the arrival of the oldest ones. First in, first out: what is left is the newest
   * arrivals, so the oldest piece came with the arrival that, counted back from the newest, completes the balance.
   */
  async findCounts(f: ModelFilter): Promise<StageCount[]> {
    const model =
      'itemId' in f ? Prisma.sql`AND i.parent_item_id = ${f.itemId}::uuid` : Prisma.empty;
    return this.db.$queryRaw<StageCount[]>`
      WITH now_in AS (
        SELECT b.series_id, i.parent_item_id, b.item_id, i.size, b.part, b.stage_id, b.qty
        FROM production_balances b
        JOIN series s ON s.id = b.series_id
        JOIN items i ON i.id = b.item_id
        WHERE b.qty > 0 AND ${seriesWhere(f)} ${model}
      ), arrivals AS (
        SELECT m.series_id, l.item_id, m.part, m.to_stage_id AS stage_id, m.created_at, m.seq,
               sum(l.qty) OVER (PARTITION BY m.series_id, l.item_id, m.part, m.to_stage_id
                                ORDER BY m.seq DESC) AS counted_back
        FROM production_moves m JOIN production_move_lines l ON l.move_id = m.id
        WHERE m.series_id IN (SELECT series_id FROM now_in)
          AND m.to_stage_id IS NOT NULL AND l.qty > 0 AND ${EFFECTIVE}
      )
      SELECT DISTINCT ON (n.series_id, n.item_id, n.part, n.stage_id)
             n.series_id AS "seriesId", n.parent_item_id AS "itemId", n.item_id AS "sizeItemId",
             n.size, n.part, n.stage_id AS "stageId", n.qty, a.created_at AS since
      FROM now_in n
      JOIN arrivals a ON a.series_id = n.series_id AND a.item_id = n.item_id AND a.part = n.part
        AND a.stage_id = n.stage_id AND a.counted_back >= n.qty
      ORDER BY n.series_id, n.item_id, n.part, n.stage_id, a.seq DESC`;
  }

  /** Where the pieces of each model are, were ruined, or left for the store: what the output of a step is held to. */
  findFlows(f: ModelFilter | { factoryId: string }): Promise<StageFlow[]> {
    const series =
      'factoryId' in f
        ? Prisma.sql`NOT s.is_closed AND s.factory_id = ${f.factoryId}::uuid`
        : seriesWhere(f);
    const model =
      'itemId' in f ? Prisma.sql`WHERE i.parent_item_id = ${f.itemId}::uuid` : Prisma.empty;
    return this.db.$queryRaw<StageFlow[]>`
      WITH flow AS (
        SELECT b.series_id, b.item_id, b.part, b.stage_id, b.qty AS here, 0 AS wasted, 0 AS stored
        FROM production_balances b JOIN series s ON s.id = b.series_id
        WHERE b.qty > 0 AND ${series}
        UNION ALL
        SELECT m.series_id, l.item_id, m.part, m.from_stage_id, 0,
               CASE WHEN m.kind = 'WASTE' THEN l.qty ELSE 0 END,
               CASE WHEN m.kind = 'TO_STORE' THEN l.qty ELSE 0 END
        FROM production_moves m
        JOIN production_move_lines l ON l.move_id = m.id
        JOIN series s ON s.id = m.series_id
        WHERE m.kind IN ('WASTE', 'TO_STORE') AND ${EFFECTIVE} AND ${series}
      )
      SELECT x.series_id AS "seriesId", i.parent_item_id AS "itemId", x.item_id AS "sizeItemId",
             i.size, x.part, st.no AS "stageNo",
             sum(x.here)::int AS here, sum(x.wasted)::int AS wasted, sum(x.stored)::int AS stored
      FROM flow x
      JOIN items i ON i.id = x.item_id
      JOIN production_stages st ON st.id = x.stage_id
      ${model}
      GROUP BY 1, 2, 3, 4, 5, 6`;
  }

  /** Who received the last pieces that came to each stage. */
  findReceivers(f: ModelFilter) {
    const model = 'itemId' in f ? Prisma.sql`AND m.item_id = ${f.itemId}::uuid` : Prisma.empty;
    return this.db.$queryRaw<
      {
        seriesId: string;
        itemId: string;
        part: ProductionPart;
        stageId: string;
        seq: bigint;
        userId: string | null;
        fullNameAr: string | null;
        fullNameEn: string | null;
      }[]
    >`
      SELECT DISTINCT ON (m.series_id, m.item_id, m.part, m.to_stage_id)
             m.series_id AS "seriesId", m.item_id AS "itemId", m.part, m.to_stage_id AS "stageId",
             m.seq, u.id AS "userId", u.full_name_ar AS "fullNameAr", u.full_name_en AS "fullNameEn"
      FROM production_moves m
      JOIN series s ON s.id = m.series_id
      LEFT JOIN users u ON u.id = m.supervisor_id
      WHERE m.kind IN ('START', 'FORWARD', 'BACK') AND ${EFFECTIVE} AND ${seriesWhere(f)} ${model}
      ORDER BY m.series_id, m.item_id, m.part, m.to_stage_id, m.seq DESC`;
  }

  /** The parts each model was started with. */
  findStartedParts(f: ModelFilter) {
    return this.db.productionMove.findMany({
      where: {
        kind: 'START',
        reversedBy: null,
        ...('seriesId' in f
          ? { seriesId: f.seriesId, itemId: f.itemId }
          : { series: { isClosed: false, ...factoryRecordsIn(f.scope) } }),
      },
      select: { seriesId: true, itemId: true, part: true },
    });
  }

  /** Planned sizes of open series whose model never started and was never received the old way (rule 5). */
  findNotStarted(f: ModelFilter) {
    const model =
      'itemId' in f ? Prisma.sql`AND i.parent_item_id = ${f.itemId}::uuid` : Prisma.empty;
    return this.db.$queryRaw<
      {
        seriesId: string;
        itemId: string;
        sizeItemId: string;
        size: string;
        qty: number;
        parts: ProductionPart[];
      }[]
    >`
      SELECT p.series_id AS "seriesId", i.parent_item_id AS "itemId", p.item_id AS "sizeItemId",
             i.size, p.planned_qty AS qty, base.production_parts::text[] AS parts
      FROM series_plan_lines p
      JOIN series s ON s.id = p.series_id
      JOIN items i ON i.id = p.item_id
      JOIN item_bases base ON base.id = i.base_id
      JOIN categories c ON c.id = base.category_id
      WHERE NOT s.is_closed AND ${seriesWhere(f)} ${model}
        AND p.planned_qty > 0 AND i.parent_item_id IS NOT NULL AND i.size IS NOT NULL
        AND c.code = 'FINISHED'
        AND NOT EXISTS (
          SELECT 1 FROM production_moves m
          WHERE m.series_id = p.series_id AND m.item_id = i.parent_item_id AND m.kind = 'START'
            AND ${EFFECTIVE})
        AND NOT EXISTS (
          SELECT 1 FROM documents d
          JOIN document_lines dl ON dl.document_id = d.id
          JOIN items ri ON ri.id = dl.item_id
          WHERE d.series_id = p.series_id AND d.type = 'FINISHED_RECEIPT' AND d.status = 'POSTED'
            AND ri.parent_item_id = i.parent_item_id)`;
  }

  findSeriesNames(ids: string[]) {
    return this.db.series.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        no: true,
        factoryId: true,
        isClosed: true,
        factory: { select: { id: true, nameAr: true, nameEn: true, seriesPrefix: true } },
        customer: { select: { id: true, nameAr: true, nameEn: true } },
      },
    });
  }

  /** The models themselves, with what is needed to name and colour them. No price or cost. */
  findModels(ids: string[]) {
    return this.db.item.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        code: true,
        variantNameAr: true,
        variantNameEn: true,
        colorHex: true,
        color: { select: { hex: true } },
        base: { select: { nameAr: true, nameEn: true, productionParts: true } },
        sizeSkus: { where: { size: { not: null } }, select: { id: true, size: true } },
      },
    });
  }

  // ── checking ──

  /** Balances that are not the sum of their moves. Always empty, unless there is a bug. */
  findDifferences() {
    return this.db.$queryRaw<
      {
        seriesId: string;
        itemId: string;
        part: ProductionPart;
        stageId: string;
        stored: number;
        expected: number;
      }[]
    >`
      WITH ledger AS (
        SELECT m.series_id, l.item_id, m.part, e.stage_id, sum(e.sign * l.qty) AS q
        FROM production_moves m
        JOIN production_move_lines l ON l.move_id = m.id
        CROSS JOIN LATERAL (VALUES (m.from_stage_id, -1), (m.to_stage_id, 1)) AS e(stage_id, sign)
        WHERE e.stage_id IS NOT NULL
        GROUP BY 1, 2, 3, 4
      )
      SELECT coalesce(l.series_id, b.series_id) AS "seriesId", coalesce(l.item_id, b.item_id) AS "itemId",
             coalesce(l.part, b.part) AS part, coalesce(l.stage_id, b.stage_id) AS "stageId",
             coalesce(b.qty, 0)::int AS stored, coalesce(l.q, 0)::int AS expected
      FROM ledger l
      FULL JOIN production_balances b ON b.series_id = l.series_id AND b.item_id = l.item_id
        AND b.part = l.part AND b.stage_id = l.stage_id
      WHERE coalesce(b.qty, 0) <> coalesce(l.q, 0)`;
  }
}
