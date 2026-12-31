import { Injectable } from '@nestjs/common';
import { Prisma, type WorkstationKind } from '@prisma/client';
import { formatSeriesNo } from '../../common/document-number';
import { BaseRepository } from '../../prisma/base.repository';
import type { PayMoney, PayOutput } from './wage-account';

export interface Station {
  kind: WorkstationKind;
  code: string;
}
/** The live payment that took a row in. */
export interface SettledIn {
  settlementId: string | null;
}
export type OutputRow = PayOutput & SettledIn & Station;
export type MoneyRow = PayMoney & SettledIn;

/** The rows of an account: what one factory's craftsmen made and took up to a day. */
export interface AccountQuery {
  factoryId: string;
  /** Some of them only. */
  workerIds?: string[];
  /** The week pay starts from. */
  start: string;
  to: string;
  /** The Saturday of the account; rows that an earlier payday settled are not part of it. */
  weekFrom: string;
}

const those = (workerIds?: string[]) =>
  workerIds ? Prisma.sql`w.id = ANY(${workerIds}::uuid[])` : Prisma.sql`TRUE`;

/** Assignments that nobody closed. */
const onNow = {
  where: { toAt: null },
  select: { workstation: { select: { kind: true, code: true } } },
} satisfies Prisma.Worker$assignmentsArgs;

@Injectable()
export class WageAccountRepository extends BaseRepository {
  /** Rule 6 needs two prices of the past: that of the row itself, and that of the row it takes from. */
  findOutputs(q: AccountQuery): Promise<OutputRow[]> {
    return this.db.$queryRaw<OutputRow[]>`
      SELECT o.id, o.worker_id AS "workerId", o.step_id AS "stepId", o.series_id AS "seriesId", o.qty,
             o.work_date::text AS "workDate", m.kind::text AS kind, m.code,
             COALESCE(own.price, reduced.price)::text AS "settledPrice", own.settlement_id AS "settlementId"
      FROM production_outputs o
      JOIN workers w ON w.id = o.worker_id
      JOIN workstations m ON m.id = o.workstation_id
      LEFT JOIN wage_settlement_outputs own ON own.output_id = o.id AND own.is_live
      LEFT JOIN wage_settlements s ON s.id = own.settlement_id
      LEFT JOIN wage_settlement_outputs reduced ON reduced.output_id = o.reverses_output_id AND reduced.is_live
      WHERE w.factory_id = ${q.factoryId}::uuid AND ${those(q.workerIds)}
        AND o.work_date BETWEEN ${q.start}::date AND ${q.to}::date
        AND (s.id IS NULL OR s.week_from >= ${q.weekFrom}::date)
      ORDER BY o.work_date, o.seq`;
  }

  findMoney(q: AccountQuery): Promise<MoneyRow[]> {
    return this.db.$queryRaw<MoneyRow[]>`
      SELECT a.id, a.worker_id AS "workerId", a.kind::text AS kind, a.amount::text AS amount,
             a.taken_on::text AS "takenOn", own.settlement_id AS "settlementId"
      FROM wage_advances a
      JOIN workers w ON w.id = a.worker_id
      LEFT JOIN wage_settlement_advances own ON own.advance_id = a.id AND own.is_live
      LEFT JOIN wage_settlements s ON s.id = own.settlement_id
      WHERE a.cancelled_at IS NULL AND w.factory_id = ${q.factoryId}::uuid AND ${those(q.workerIds)}
        AND a.taken_on BETWEEN ${q.start}::date AND ${q.to}::date
        AND (s.id IS NULL OR s.week_from >= ${q.weekFrom}::date)
      ORDER BY a.taken_on, a.kind`;
  }

  /** Everyone of the factory, the stopped ones too, with the machines they are on now. */
  async findWorkers(factoryId: string, workerIds?: string[]) {
    const rows = await this.db.worker.findMany({
      where: { factoryId, ...(workerIds ? { id: { in: workerIds } } : {}) },
      select: {
        id: true,
        name: true,
        isActive: true,
        assignments: onNow,
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return rows.map(({ assignments, ...w }) => ({
      ...w,
      onNow: assignments.map((a): Station => a.workstation),
    }));
  }

  /** One craftsman, wherever they work. */
  async findWorker(id: string) {
    const found = await this.db.worker.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        isActive: true,
        factory: { select: { id: true, nameAr: true, nameEn: true } },
        assignments: onNow,
      },
    });
    if (!found) return null;
    const { assignments, ...worker } = found;
    return { ...worker, onNow: assignments.map((a): Station => a.workstation) };
  }

  /** The number of each series as people say it. */
  async findSeries(ids: string[]): Promise<Map<string, string>> {
    const rows = await this.db.series.findMany({
      where: { id: { in: ids } },
      select: { id: true, no: true, factory: { select: { seriesPrefix: true } } },
    });
    return new Map(rows.map((s) => [s.id, formatSeriesNo(s.factory.seriesPrefix, s.no)]));
  }
}
