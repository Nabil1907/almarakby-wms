import { Injectable } from '@nestjs/common';
import { BaseRepository } from '../../prisma/base.repository';
import { asDate, dateText } from './wage-weeks';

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
  async findCovering(factoryId: string, weekFrom: string, workerIds?: string[]) {
    const rows = await this.db.wageSettlement.findMany({
      where: {
        worker: { factoryId },
        workerId: workerIds && { in: workerIds },
        weekFrom: { gte: asDate(weekFrom) },
        cancelledAt: null,
      },
      orderBy: { weekFrom: 'asc' },
      distinct: ['workerId'],
    });
    return new Map(
      rows.map((s) => [
        s.workerId,
        { ...s, weekFrom: dateText(s.weekFrom), weekTo: dateText(s.weekTo) },
      ]),
    );
  }
}
