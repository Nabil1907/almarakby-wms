import { Injectable } from '@nestjs/common';
import { BaseRepository } from '../../prisma/base.repository';

/** What was paid. A payment is never changed, only cancelled. */
@Injectable()
export class WageSettlementRepository extends BaseRepository {
  async anyLive(): Promise<boolean> {
    return !!(await this.db.wageSettlement.findFirst({
      where: { cancelledAt: null },
      select: { id: true },
    }));
  }
}
