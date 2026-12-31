import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';
import { asDate, dateText } from './wage-weeks';

const named = { select: { fullNameAr: true, fullNameEn: true } };
const view = {
  id: true,
  workerId: true,
  factoryId: true,
  weekFrom: true,
  weekTo: true,
  pieces: true,
  piecePay: true,
  pocketMoney: true,
  advances: true,
  before: true,
  net: true,
  paidAt: true,
  paidBy: named,
  cancelledAt: true,
  cancelReason: true,
  cancelledBy: named,
} satisfies Prisma.WageSettlementSelect;
type Row = Prisma.WageSettlementGetPayload<{ select: typeof view }>;
const viewed = (s: Row) => ({
  ...s,
  weekFrom: dateText(s.weekFrom),
  weekTo: dateText(s.weekTo),
});
export type Settlement = ReturnType<typeof viewed>;

export interface NewSettlement {
  id: string;
  workerId: string;
  factoryId: string;
  week: { from: string; to: string };
  pieces: number;
  piecePay: string;
  pocketMoney: string;
  advances: string;
  before: string;
  net: string;
  paidById: string;
  outputs: { outputId: string; price: string; amount: string }[];
  /** Pocket money and advances. */
  moneyIds: string[];
}

/** What was paid. A payment is never changed, only cancelled. */
@Injectable()
export class WageSettlementRepository extends BaseRepository {
  async anyLive(): Promise<boolean> {
    return !!(await this.db.wageSettlement.findFirst({
      where: { cancelledAt: null },
      select: { id: true },
    }));
  }

  /** The payday that settled each account of a week: that week's own, or the first one after it. */
  async findCovering(
    factoryId: string,
    weekFrom: string,
    workerIds?: string[],
  ): Promise<Map<string, Settlement>> {
    const rows = await this.db.wageSettlement.findMany({
      where: {
        worker: { factoryId },
        workerId: workerIds && { in: workerIds },
        weekFrom: { gte: asDate(weekFrom) },
        cancelledAt: null,
      },
      select: view,
      orderBy: { weekFrom: 'asc' },
      distinct: ['workerId'],
    });
    return new Map(rows.map((s) => [s.workerId, viewed(s)]));
  }

  /** The last week each of them was paid for. */
  async findLatestWeeks(workerIds: string[]): Promise<Map<string, string>> {
    const rows = await this.db.wageSettlement.groupBy({
      by: ['workerId'],
      where: { workerId: { in: workerIds }, cancelledAt: null },
      _max: { weekFrom: true },
    });
    return new Map(rows.map((r) => [r.workerId, dateText(r._max.weekFrom!)]));
  }

  /** Every payment of one craftsman, the cancelled ones too, oldest week first. */
  async findOf(workerId: string): Promise<Settlement[]> {
    const rows = await this.db.wageSettlement.findMany({
      where: { workerId },
      select: view,
      orderBy: [{ weekFrom: 'asc' }, { paidAt: 'asc' }],
    });
    return rows.map(viewed);
  }

  async findByIds(ids: string[]): Promise<Settlement[]> {
    const rows = await this.db.wageSettlement.findMany({
      where: { id: { in: ids } },
      select: view,
    });
    return rows.map(viewed);
  }

  /** The payment with a copy of every row in it: its price and amount stay as they were on this day. */
  async create({ week, outputs, moneyIds, ...row }: NewSettlement): Promise<void> {
    await this.db.wageSettlement.create({
      data: {
        ...row,
        weekFrom: asDate(week.from),
        weekTo: asDate(week.to),
        paidAt: new Date(),
      },
    });
    const settlementId = row.id;
    await this.db.wageSettlementOutput.createMany({
      data: outputs.map((o) => ({ ...o, settlementId })),
    });
    await this.db.wageSettlementAdvance.createMany({
      data: moneyIds.map((advanceId) => ({ advanceId, settlementId })),
    });
  }

  /** Its rows are open again; the snapshot itself stays. */
  async cancel(id: string, cancelledById: string, cancelReason: string): Promise<void> {
    await this.db.wageSettlement.update({
      where: { id },
      data: { cancelledAt: new Date(), cancelledById, cancelReason },
    });
    const rows = { where: { settlementId: id }, data: { isLive: false } };
    await this.db.wageSettlementOutput.updateMany(rows);
    await this.db.wageSettlementAdvance.updateMany(rows);
  }
}
