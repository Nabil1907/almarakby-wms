import { Injectable } from '@nestjs/common';
import type { ProductionPart } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';

export interface TagKey {
  itemId: string;
  part: ProductionPart;
}

const view = { code: true, seriesId: true, itemId: true, part: true } as const;

/** The codes on the scan cards. A row is written once and never changes: the card is on paper. */
@Injectable()
export class ProductionTagRepository extends BaseRepository {
  findByCode(code: string) {
    return this.db.productionTag.findUnique({ where: { code }, select: view });
  }

  findOfSeries(seriesId: string) {
    return this.db.productionTag.findMany({ where: { seriesId }, select: view });
  }

  /** Leaves out what is there already, also when someone else writes it at the same moment. */
  async addMissing(rows: (TagKey & { seriesId: string; code: string; createdById: string })[]) {
    await this.db.productionTag.createMany({ data: rows, skipDuplicates: true });
  }
}
