import { Injectable } from '@nestjs/common';
import type { WageAdvanceKind } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';
import { asDate, dateText } from './wage-weeks';

export interface NewAdvance {
  id: string;
  workerId: string;
  kind: WageAdvanceKind;
  amount: string;
  takenOn: string;
  createdById: string;
}

/** مصروف and سلفة. An amount is never rewritten: the old row is cancelled and a new one takes its place. */
@Injectable()
export class WageAdvanceRepository extends BaseRepository {
  /** The entries of one day that are not cancelled, with the week whose payday took each off. */
  async findDay(workerIds: string[], day: string) {
    const rows = await this.db.wageAdvance.findMany({
      where: { workerId: { in: workerIds }, takenOn: asDate(day), cancelledAt: null },
      select: {
        id: true,
        workerId: true,
        kind: true,
        amount: true,
        settlements: {
          where: { isLive: true },
          select: { settlement: { select: { weekTo: true } } },
        },
      },
    });
    return rows.map(({ settlements: [s], ...a }) => ({
      ...a,
      settledWeekTo: s ? dateText(s.settlement.weekTo) : null,
    }));
  }

  /** Each craftsman's last مصروف before a day. */
  findUsual(workerIds: string[], day: string) {
    return this.db.$queryRaw<{ workerId: string; amount: string }[]>`
      SELECT DISTINCT ON (worker_id) worker_id AS "workerId", amount::text AS amount
      FROM wage_advances
      WHERE worker_id = ANY(${workerIds}::uuid[]) AND kind = 'POCKET' AND cancelled_at IS NULL
        AND taken_on < ${day}::date
      ORDER BY worker_id, taken_on DESC`;
  }

  /** Whichever of these ids were ever used. */
  async findUsedIds(ids: string[]): Promise<string[]> {
    const rows = await this.db.wageAdvance.findMany({
      where: { id: { in: ids } },
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }

  async create({ takenOn, ...row }: NewAdvance): Promise<void> {
    await this.db.wageAdvance.create({
      data: { ...row, takenOn: asDate(takenOn), createdAt: new Date() },
    });
  }

  async cancel(id: string, cancelledById: string, cancelReason: string): Promise<void> {
    await this.db.wageAdvance.update({
      where: { id },
      data: { cancelledAt: new Date(), cancelledById, cancelReason },
    });
  }
}
