import { Injectable } from '@nestjs/common';
import type { DocumentType } from '@prisma/client';
import { BaseRepository } from '../../../prisma/base.repository';

export type GlobalSequenceKind = 'ORDER' | 'INVOICE';

@Injectable()
export class DocSequenceRepository extends BaseRepository {
  /**
   * Locks the counter of (factory, type, year), creating it on first use, and returns its last number.
   * The lock is held until the caller's transaction ends.
   */
  async lockSequence(factoryId: string, docType: DocumentType, year: number): Promise<number> {
    // Two creators racing is fine: one insert wins, both then lock.
    await this.db.$executeRaw`
      INSERT INTO doc_sequences (factory_id, doc_type, year, last_number)
      VALUES (${factoryId}::uuid, ${docType}::document_type, ${year}, 0)
      ON CONFLICT (factory_id, doc_type, year) DO NOTHING`;
    const rows = await this.db.$queryRaw<{ last_number: number }[]>`
      SELECT last_number FROM doc_sequences
      WHERE factory_id = ${factoryId}::uuid AND doc_type = ${docType}::document_type AND year = ${year}
      FOR UPDATE`;
    return rows[0].last_number;
  }

  async saveLastNumber(
    factoryId: string,
    docType: DocumentType,
    year: number,
    number: number,
  ): Promise<void> {
    await this.db.$executeRaw`
      UPDATE doc_sequences SET last_number = ${number}
      WHERE factory_id = ${factoryId}::uuid AND doc_type = ${docType}::document_type AND year = ${year}`;
  }

  /** Company-wide counters (customer orders, invoices): same locking, one counter per (kind, year). */
  async lockGlobalSequence(kind: GlobalSequenceKind, year: number): Promise<number> {
    await this.db.$executeRaw`
      INSERT INTO global_sequences (kind, year, last_number)
      VALUES (${kind}, ${year}, 0)
      ON CONFLICT (kind, year) DO NOTHING`;
    const rows = await this.db.$queryRaw<{ last_number: number }[]>`
      SELECT last_number FROM global_sequences WHERE kind = ${kind} AND year = ${year} FOR UPDATE`;
    return rows[0].last_number;
  }

  async saveGlobalLastNumber(
    kind: GlobalSequenceKind,
    year: number,
    number: number,
  ): Promise<void> {
    await this.db.$executeRaw`
      UPDATE global_sequences SET last_number = ${number} WHERE kind = ${kind} AND year = ${year}`;
  }
}
