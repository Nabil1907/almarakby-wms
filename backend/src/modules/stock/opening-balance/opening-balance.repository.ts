import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { itemInclude } from '../stock-view';
import { BaseRepository } from '../../../prisma/base.repository';

const lineInclude = {
  item: { include: itemInclude },
  location: true,
  rolls: {
    include: { location: true, roll: { select: { id: true, code: true } } },
    orderBy: { createdAt: 'asc' },
  },
} as const;

export type OpeningLine = Prisma.DocumentLineGetPayload<{ include: typeof lineInclude }>;

@Injectable()
export class OpeningBalanceRepository extends BaseRepository {
  findDraft(warehouseId: string) {
    return this.db.document.findFirst({
      where: { type: 'OPENING_BALANCE', warehouseId, status: 'DRAFT' },
    });
  }

  findWithWarehouse(id: string) {
    return this.db.document.findFirst({
      where: { id, type: 'OPENING_BALANCE' },
      include: { warehouse: true, factory: true },
    });
  }

  getWithWarehouse(id: string) {
    return this.db.document.findUniqueOrThrow({
      where: { id },
      include: { warehouse: true, factory: true },
    });
  }

  /** Newest first, drafts and posted ones. */
  findRecent(warehouseIds: string[]) {
    return this.db.document.findMany({
      where: { type: 'OPENING_BALANCE', warehouseId: { in: warehouseIds } },
      include: { factory: true },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  findLines(documentId: string) {
    return this.db.documentLine.findMany({
      where: { documentId },
      include: lineInclude,
      orderBy: { lineNo: 'asc' },
    });
  }

  findLine(documentId: string, id: string) {
    return this.db.documentLine.findFirst({ where: { id, documentId }, include: lineInclude });
  }

  /** A line for an item counted by roll: it starts empty, its roll rows follow. */
  createRollLine(documentId: string, lineNo: number, itemId: string) {
    return this.db.documentLine.create({
      data: { documentId, lineNo, itemId, qtyActual: '0' },
      include: lineInclude,
    });
  }

  /** The line's quantity becomes the sum of its roll rows. */
  async refreshLineTotal(lineId: string): Promise<void> {
    const agg = await this.db.documentLineRoll.aggregate({
      where: { lineId },
      _sum: { actualLength: true },
    });
    await this.db.documentLine.update({
      where: { id: lineId },
      data: { qtyActual: agg._sum.actualLength?.toFixed(3) ?? '0.000' },
    });
  }

  async deleteLineWithRolls(lineId: string): Promise<void> {
    await this.db.documentLineRoll.deleteMany({ where: { lineId } });
    await this.db.documentLine.delete({ where: { id: lineId } });
  }

  findRollRow(documentId: string, lineId: string, id: string) {
    return this.db.documentLineRoll.findFirst({
      where: { id, lineId, line: { documentId } },
      include: { line: { include: { item: true } } },
    });
  }

  async deleteRollRow(id: string): Promise<void> {
    await this.db.documentLineRoll.delete({ where: { id } });
  }

  countRollRows(lineId: string): Promise<number> {
    return this.db.documentLineRoll.count({ where: { lineId } });
  }
}
