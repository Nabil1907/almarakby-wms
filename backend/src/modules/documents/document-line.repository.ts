import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';

@Injectable()
export class DocumentLineRepository extends BaseRepository {
  create(data: Prisma.DocumentLineUncheckedCreateInput) {
    return this.db.documentLine.create({ data });
  }

  findWithRolls(documentId: string) {
    return this.db.documentLine.findMany({ where: { documentId }, include: { rolls: true } });
  }

  async addRoll(data: Prisma.DocumentLineRollUncheckedCreateInput): Promise<void> {
    await this.db.documentLineRoll.create({ data });
  }

  /** Points a roll row at the roll that posting created for it. */
  async linkRoll(rowId: string, rollId: string): Promise<void> {
    await this.db.documentLineRoll.update({ where: { id: rowId }, data: { rollId } });
  }
}
