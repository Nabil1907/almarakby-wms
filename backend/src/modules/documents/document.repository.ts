import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';

@Injectable()
export class DocumentRepository extends BaseRepository {
  /** What the stock engine needs to know about the document it posts for. */
  findPostingInfo(id: string) {
    return this.db.document.findUnique({
      where: { id },
      select: { id: true, type: true, factoryId: true, postedAt: true },
    });
  }

  /** Holds the document until the caller's transaction ends, so it is posted or changed only once. */
  async lockById(id: string): Promise<{ id: string; status: string } | undefined> {
    const rows = await this.db.$queryRaw<
      { id: string; status: string }[]
    >`SELECT id, status FROM documents WHERE id = ${id}::uuid FOR UPDATE`;
    return rows[0];
  }

  /** A temporary negative number: a draft gets its real one when it is posted. */
  async nextDraftNumber(): Promise<number> {
    const [{ n }] = await this.db.$queryRaw<{ n: bigint }[]>`SELECT nextval('draft_doc_seq') AS n`;
    return -Number(n);
  }

  create(data: Prisma.DocumentUncheckedCreateInput) {
    return this.db.document.create({ data });
  }

  async assignNumber(id: string, number: number, year: number): Promise<void> {
    await this.db.document.update({ where: { id }, data: { number, year } });
  }

  setStatus(id: string, status: string) {
    return this.db.document.update({ where: { id }, data: { status } });
  }

  markPosted(id: string, byUserId: string, at: Date) {
    return this.db.document.update({
      where: { id },
      data: { status: 'POSTED', postedAt: at, postedById: byUserId },
    });
  }

  /** Which of these documents are in the status. */
  async findIdsInStatus(ids: string[], status: string): Promise<string[]> {
    if (ids.length === 0) return [];
    const rows = await this.db.document.findMany({
      where: { id: { in: ids }, status },
      select: { id: true },
    });
    return rows.map((d) => d.id);
  }

  findById(id: string) {
    return this.db.document.findUnique({ where: { id } });
  }

  getById(id: string) {
    return this.db.document.findUniqueOrThrow({ where: { id } });
  }

  /** The posted REVERSAL document that undoes `original` in the ledger. */
  createReversal(
    original: { id: string; factoryId: string; warehouseId: string | null },
    r: { year: number; number: number; reason: string; byUserId: string },
  ) {
    return this.db.document.create({
      data: {
        type: 'REVERSAL',
        factoryId: original.factoryId,
        warehouseId: original.warehouseId,
        reversesDocumentId: original.id,
        reason: r.reason,
        status: 'POSTED',
        year: r.year,
        number: r.number,
        createdById: r.byUserId,
        postedAt: new Date(),
        postedById: r.byUserId,
      },
    });
  }

  /** A document that posts the moment it is created: no draft, no confirm step. */
  createPosted(
    data: Omit<
      Prisma.DocumentUncheckedCreateInput,
      'status' | 'createdById' | 'postedAt' | 'postedById'
    >,
    byUserId: string,
  ) {
    return this.db.document.create({
      data: {
        ...data,
        status: 'POSTED',
        createdById: byUserId,
        postedAt: new Date(),
        postedById: byUserId,
      },
    });
  }
}
