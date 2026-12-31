import { Injectable } from '@nestjs/common';
import { Prisma, type ProductionPart, type WorkstationKind } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';
import { factoryRecordsIn, type VisibleScope } from '../rbac/visible-scope';
import type { Week } from './production-days';
import type { StepTotal } from './production-output';

export interface NewOutput {
  workstationId: string;
  workerId: string;
  stepId: string;
  seriesId: string;
  itemId: string;
  qty: number;
  workDate: string;
  reversesOutputId?: string;
  note: string | null;
  clientRequestId: string;
  createdById: string;
}

/** One box of the sheet: a machine doing a step on one size. */
export interface OutputCell {
  workstationId: string;
  stepId: string;
  sizeItemId: string;
  /** This week. */
  qty: number;
  before: number;
  /** All weeks, also the ones after this one. */
  total: number;
}

/** What one craftsman has in one box of the sheet in a week. */
export interface CellMaker {
  workstationId: string;
  stepId: string;
  sizeItemId: string;
  id: string;
  name: string;
  qty: number;
}

/** What one craftsman made of one size on one machine in a week. */
export interface WeekEntry {
  workstationId: string;
  stepId: string;
  seriesId: string;
  size: string;
  worker: string;
  qty: number;
}

export interface OutputShare {
  factoryId: string;
  workstation: { id: string; code: string; kind: WorkstationKind };
  step: { id: string; stageId: string; part: ProductionPart; nameAr: string; nameEn: string };
  worker: { id: string; name: string };
  qty: number;
}

const day = (d: string) => new Date(`${d}T00:00:00Z`);

/** The ledger of what each craftsman finished on each machine. Whoever writes holds the series first. */
@Injectable()
export class ProductionOutputRepository extends BaseRepository {
  async append(rows: NewOutput[]): Promise<string[]> {
    const ids: string[] = [];
    // One by one: the order they are written in is the order they are taken back in.
    for (const { workDate, ...row } of rows)
      ids.push(
        (
          await this.db.productionOutput.create({
            data: { ...row, workDate: day(workDate), createdAt: new Date() },
            select: { id: true },
          })
        ).id,
      );
    return ids;
  }

  findByRequestId(clientRequestId: string) {
    return this.db.productionOutput.findMany({
      where: { clientRequestId },
      select: { createdById: true, seriesId: true, workstationId: true, stepId: true },
    });
  }

  /** Every machine and step that made something of a model, by size. */
  findCells(seriesId: string, itemId: string, stepIds: string[], w: Week): Promise<OutputCell[]> {
    return this.db.$queryRaw<OutputCell[]>`
      SELECT o.workstation_id AS "workstationId", o.step_id AS "stepId", o.item_id AS "sizeItemId",
             coalesce(sum(o.qty) FILTER (WHERE o.work_date BETWEEN ${w.from}::date AND ${w.to}::date), 0)::int AS qty,
             coalesce(sum(o.qty) FILTER (WHERE o.work_date < ${w.from}::date), 0)::int AS before,
             sum(o.qty)::int AS total
      FROM production_outputs o JOIN items i ON i.id = o.item_id
      WHERE o.series_id = ${seriesId}::uuid AND i.parent_item_id = ${itemId}::uuid
        AND o.step_id = ANY(${stepIds}::uuid[])
      GROUP BY 1, 2, 3
      HAVING sum(o.qty) <> 0`;
  }

  /** Who made the pieces of each box in one week, in the order they started on it. */
  findMakers(seriesId: string, itemId: string, stepIds: string[], w: Week): Promise<CellMaker[]> {
    return this.db.$queryRaw<CellMaker[]>`
      SELECT o.workstation_id AS "workstationId", o.step_id AS "stepId", o.item_id AS "sizeItemId",
             w.id, w.name, sum(o.qty)::int AS qty
      FROM production_outputs o
      JOIN items i ON i.id = o.item_id
      JOIN workers w ON w.id = o.worker_id
      WHERE o.series_id = ${seriesId}::uuid AND i.parent_item_id = ${itemId}::uuid
        AND o.step_id = ANY(${stepIds}::uuid[])
        AND o.work_date BETWEEN ${w.from}::date AND ${w.to}::date
      GROUP BY 1, 2, 3, w.id
      HAVING sum(o.qty) > 0
      ORDER BY min(o.seq)`;
  }

  /** What is left of each entry of one box in one week, newest first. */
  findEntries(
    at: { workstationId: string; stepId: string; seriesId: string; itemId: string },
    w: Week,
  ) {
    return this.db.$queryRaw<{ id: string; workerId: string; workDate: string; left: number }[]>`
      SELECT o.id, o.worker_id AS "workerId", o.work_date::text AS "workDate",
             (o.qty + coalesce(sum(r.qty), 0))::int AS "left"
      FROM production_outputs o LEFT JOIN production_outputs r ON r.reverses_output_id = o.id
      WHERE o.workstation_id = ${at.workstationId}::uuid AND o.step_id = ${at.stepId}::uuid
        AND o.series_id = ${at.seriesId}::uuid AND o.item_id = ${at.itemId}::uuid
        AND o.qty > 0 AND o.work_date BETWEEN ${w.from}::date AND ${w.to}::date
      GROUP BY o.id
      HAVING o.qty + coalesce(sum(r.qty), 0) > 0
      ORDER BY o.seq DESC`;
  }

  /** Output of each step by size, for one model or for every open series the user sees. */
  findStepTotals(f: { scope: VisibleScope } | { seriesId: string; itemId: string }) {
    const where =
      'seriesId' in f
        ? Prisma.sql`o.series_id = ${f.seriesId}::uuid AND i.parent_item_id = ${f.itemId}::uuid`
        : f.scope === 'ALL'
          ? Prisma.sql`NOT s.is_closed`
          : Prisma.sql`NOT s.is_closed AND s.factory_id = ANY(${[
              ...f.scope.factoryIds,
              ...f.scope.warehouseFactoryIds,
            ]}::uuid[])`;
    return this.db.$queryRaw<StepTotal[]>`
      SELECT o.series_id AS "seriesId", i.parent_item_id AS "itemId", o.item_id AS "sizeItemId",
             o.step_id AS "stepId", sum(o.qty)::int AS qty
      FROM production_outputs o
      JOIN series s ON s.id = o.series_id
      JOIN items i ON i.id = o.item_id
      WHERE ${where}
      GROUP BY 1, 2, 3, 4`;
  }

  /** Models that something was made of in a week, closed series too. */
  findModelsMade(factoryId: string, stepIds: string[], w: Week) {
    return this.db.$queryRaw<{ seriesId: string; itemId: string }[]>`
      SELECT o.series_id AS "seriesId", i.parent_item_id AS "itemId"
      FROM production_outputs o
      JOIN series s ON s.id = o.series_id
      JOIN items i ON i.id = o.item_id
      WHERE s.factory_id = ${factoryId}::uuid AND o.step_id = ANY(${stepIds}::uuid[])
        AND o.work_date BETWEEN ${w.from}::date AND ${w.to}::date
      GROUP BY 1, 2
      HAVING sum(o.qty) > 0`;
  }

  /** A week of some steps for all the series of a factory, whoever made it. */
  findWeek(factoryId: string, stepIds: string[], w: Week): Promise<WeekEntry[]> {
    return this.db.$queryRaw<WeekEntry[]>`
      SELECT o.workstation_id AS "workstationId", o.step_id AS "stepId", o.series_id AS "seriesId",
             i.size, w.name AS worker, sum(o.qty)::int AS qty
      FROM production_outputs o
      JOIN series s ON s.id = o.series_id
      JOIN items i ON i.id = o.item_id
      JOIN workers w ON w.id = o.worker_id
      WHERE s.factory_id = ${factoryId}::uuid AND o.step_id = ANY(${stepIds}::uuid[])
        AND o.work_date BETWEEN ${w.from}::date AND ${w.to}::date
      GROUP BY 1, 2, 3, 4, w.id
      HAVING sum(o.qty) <> 0
      ORDER BY min(o.seq)`;
  }

  /** Who made how much on which machine, and on which step it was then. */
  async findShares(scope: VisibleScope, w: Week): Promise<OutputShare[]> {
    const rows = await this.db.productionOutput.groupBy({
      by: ['workstationId', 'stepId', 'workerId'],
      where: {
        workstation: factoryRecordsIn(scope),
        workDate: { gte: day(w.from), lte: day(w.to) },
      },
      _sum: { qty: true },
      having: { qty: { _sum: { gt: 0 } } },
    });
    const ids = (key: 'workstationId' | 'stepId' | 'workerId') => ({
      id: { in: [...new Set(rows.map((r) => r[key]))] },
    });
    const [workstations, steps, workers] = await Promise.all([
      this.db.workstation.findMany({
        where: ids('workstationId'),
        select: { id: true, code: true, kind: true, factoryId: true },
      }),
      this.db.productionStep.findMany({
        where: ids('stepId'),
        select: { id: true, stageId: true, part: true, nameAr: true, nameEn: true },
      }),
      this.db.worker.findMany({ where: ids('workerId'), select: { id: true, name: true } }),
    ]);
    const by = <T extends { id: string }>(list: T[]) => new Map(list.map((x) => [x.id, x]));
    const [w1, s1, p1] = [by(workstations), by(steps), by(workers)];
    return rows.map((r) => {
      const { factoryId, ...workstation } = w1.get(r.workstationId)!;
      return {
        factoryId,
        workstation,
        step: s1.get(r.stepId)!,
        worker: p1.get(r.workerId)!,
        qty: r._sum.qty ?? 0,
      };
    });
  }
}
