import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';
import type { PriceRow } from './wage-account';
import { asDate, dateText } from './wage-weeks';

const view = { stepId: true, price: true, fromWeek: true } satisfies Prisma.WagePriceSelect;

/** Output of a step whose week is in `[from, to)`; an open end where null. */
export interface TouchedWeeks {
  stepId: string;
  price: string;
  from: string | null;
  to: string | null;
}

/** What one piece of each step pays, by the week it starts from. */
@Injectable()
export class WagePriceRepository extends BaseRepository {
  async findAll(): Promise<PriceRow[]> {
    const rows = await this.db.wagePrice.findMany({ select: view, orderBy: { fromWeek: 'asc' } });
    return rows.map((r) => ({ ...r, fromWeek: dateText(r.fromWeek) }));
  }

  async save(stepId: string, fromWeek: string, price: string, updatedById: string): Promise<void> {
    const week = asDate(fromWeek);
    await this.db.wagePrice.upsert({
      where: { stepId_fromWeek: { stepId, fromWeek: week } },
      create: { stepId, fromWeek: week, price, updatedById },
      update: { price, updatedById },
    });
  }

  /** How many craftsmen were already paid for this work at another price. */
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
      WHERE so.is_live AND (${Prisma.join(any, ' OR ')})`;
    return row.n;
  }

  /** What was made of each step in a week, in these factories. */
  findMade(factoryIds: 'ALL' | string[], from: string, to: string) {
    const where =
      factoryIds === 'ALL'
        ? Prisma.sql`TRUE`
        : Prisma.sql`w.factory_id = ANY(${factoryIds}::uuid[])`;
    return this.db.$queryRaw<{ stepId: string; qty: number }[]>`
      SELECT o.step_id AS "stepId", sum(o.qty)::int AS qty
      FROM production_outputs o JOIN workers w ON w.id = o.worker_id
      WHERE o.work_date BETWEEN ${from}::date AND ${to}::date AND ${where}
      GROUP BY 1`;
  }
}
