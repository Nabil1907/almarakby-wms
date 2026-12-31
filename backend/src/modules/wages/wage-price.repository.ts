import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';
import type { PriceRows, WorkerPriceRow } from './wage-account';
import { asDate, dateText } from './wage-weeks';

const view = { stepId: true, price: true, fromWeek: true } satisfies Prisma.WagePriceSelect;

/** Output of a step whose week is in `[from, to)`; an open end where null. */
export interface TouchedWeeks {
  stepId: string;
  price: string;
  from: string | null;
  to: string | null;
}

export type OwnPrice = Omit<WorkerPriceRow, 'price'> & { price: string | null };

/** What one piece of each step pays, by the week it starts from. */
@Injectable()
export class WagePriceRepository extends BaseRepository {
  async findAll(): Promise<PriceRows> {
    const [steps, workers] = await Promise.all([
      this.db.wagePrice.findMany({ select: view, orderBy: { fromWeek: 'asc' } }),
      this.db.wageWorkerPrice.findMany({
        select: { ...view, workerId: true },
        orderBy: { fromWeek: 'asc' },
      }),
    ]);
    const dated = <T extends { fromWeek: Date }>(r: T) => ({
      ...r,
      fromWeek: dateText(r.fromWeek),
    });
    return { steps: steps.map(dated), workers: workers.map(dated) };
  }

  /** Null puts the craftsman back on the step's price from that week. */
  async saveOwn({ workerId, stepId, fromWeek, price }: OwnPrice, updatedById: string) {
    const key = { workerId, stepId, fromWeek: asDate(fromWeek) };
    await this.db.wageWorkerPrice.upsert({
      where: { workerId_stepId_fromWeek: key },
      create: { ...key, price, updatedById },
      update: { price, updatedById },
    });
  }

  /** Everyone who can have a price of their own on a step, with where they work. */
  findPeople(factoryIds: 'ALL' | string[]) {
    return this.db.worker.findMany({
      where: factoryIds === 'ALL' ? {} : { factoryId: { in: factoryIds } },
      select: {
        id: true,
        name: true,
        isActive: true,
        factory: { select: { nameAr: true, nameEn: true } },
        assignments: {
          where: { toAt: null },
          select: { workstation: { select: { kind: true, code: true, stepId: true } } },
        },
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
  }

  /** What these craftsmen were already paid for a step, from a day on. */
  findPaid(stepId: string, workerIds: string[], from: string) {
    return this.db.$queryRaw<{ workerId: string; stepId: string; price: string; day: string }[]>`
      SELECT DISTINCT o.worker_id AS "workerId", o.step_id AS "stepId", so.price::text AS price,
             o.work_date::text AS day
      FROM wage_settlement_outputs so JOIN production_outputs o ON o.id = so.output_id
      WHERE so.is_live AND o.step_id = ${stepId}::uuid AND o.worker_id = ANY(${workerIds}::uuid[])
        AND o.work_date >= ${from}::date`;
  }

  async save(stepId: string, fromWeek: string, price: string, updatedById: string): Promise<void> {
    const week = asDate(fromWeek);
    await this.db.wagePrice.upsert({
      where: { stepId_fromWeek: { stepId, fromWeek: week } },
      create: { stepId, fromWeek: week, price, updatedById },
      update: { price, updatedById },
    });
  }

  /** How many craftsmen were already paid for this work at another price. Those with a price of their own do not count. */
  async countPaid(touched: TouchedWeeks[]): Promise<number> {
    if (touched.length === 0) return 0;
    const any = touched.map(
      (t) => Prisma.sql`(o.step_id = ${t.stepId}::uuid AND so.price <> ${t.price}::numeric
        AND (${t.from}::date IS NULL OR o.work_date >= ${t.from}::date)
        AND (${t.to}::date IS NULL OR o.work_date < ${t.to}::date))`,
    );
    const [row] = await this.db.$queryRaw<{ n: number }[]>`
      SELECT count(DISTINCT o.worker_id)::int AS n
      FROM wage_settlement_outputs so JOIN production_outputs o ON o.id = so.output_id
      WHERE so.is_live AND (${Prisma.join(any, ' OR ')})
        AND (SELECT p.price FROM wage_worker_prices p
             WHERE p.worker_id = o.worker_id AND p.step_id = o.step_id AND p.from_week <= o.work_date
             ORDER BY p.from_week DESC LIMIT 1) IS NULL`;
    return row.n;
  }

  /** What each craftsman made of each step in a week, in these factories. */
  findMade(factoryIds: 'ALL' | string[], from: string, to: string) {
    const where =
      factoryIds === 'ALL'
        ? Prisma.sql`TRUE`
        : Prisma.sql`w.factory_id = ANY(${factoryIds}::uuid[])`;
    return this.db.$queryRaw<{ stepId: string; workerId: string; qty: number }[]>`
      SELECT o.step_id AS "stepId", o.worker_id AS "workerId", sum(o.qty)::int AS qty
      FROM production_outputs o JOIN workers w ON w.id = o.worker_id
      WHERE o.work_date BETWEEN ${from}::date AND ${to}::date AND ${where}
      GROUP BY 1, 2`;
  }
}
