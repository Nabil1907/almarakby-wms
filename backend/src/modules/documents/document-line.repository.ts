import { Injectable } from '@nestjs/common';
import type { DocumentLine, Prisma } from '@prisma/client';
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

  async setActualQty(id: string, qtyActual: string): Promise<void> {
    await this.db.documentLine.update({ where: { id }, data: { qtyActual } });
  }

  async setReceivedQty(id: string, qtyReceived: string): Promise<void> {
    await this.db.documentLine.update({ where: { id }, data: { qtyReceived } });
  }

  /** What somebody decided about a line that arrived short or over. */
  async saveDifferenceDecision(
    id: string,
    diffDecision: NonNullable<DocumentLine['diffDecision']>,
    byUserId: string,
  ): Promise<void> {
    await this.db.documentLine.update({
      where: { id },
      data: { diffDecision, diffResolvedAt: new Date(), diffResolvedById: byUserId },
    });
  }

  async setRollLength(rowId: string, actualLength: string): Promise<void> {
    await this.db.documentLineRoll.update({ where: { id: rowId }, data: { actualLength } });
  }

  /** Records on the transfer's own roll row what arrived. */
  async setRollArrival(
    lineIds: string[],
    rollId: string,
    data: Pick<Prisma.DocumentLineRollUncheckedUpdateManyInput, 'receivedLength' | 'sentLength'>,
  ): Promise<void> {
    await this.db.documentLineRoll.updateMany({ where: { lineId: { in: lineIds }, rollId }, data });
  }
}
