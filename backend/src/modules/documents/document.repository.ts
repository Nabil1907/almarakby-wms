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
  async lockById(id: string): Promise<void> {
    await this.db.$queryRaw`SELECT id FROM documents WHERE id = ${id}::uuid FOR UPDATE`;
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
}
