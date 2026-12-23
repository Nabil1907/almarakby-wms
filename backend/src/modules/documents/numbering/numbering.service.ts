import { Injectable } from '@nestjs/common';
import { TransactionManager } from '../../../prisma/transaction-manager';
import type { DocumentType } from '@prisma/client';

const CAIRO = new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', year: 'numeric' });

/** The calendar year of `date` in Cairo: 31 Dec 23:30 Cairo is still that year, 00:10 on 1 Jan is the next. */
export function cairoYear(date: Date): number {
  return Number(CAIRO.format(date));
}

/**
 * Document numbers: one counter per (factory, type, year), restarting at 1 each year.
 * Call it ONLY inside the transaction that posts the document: the row lock is held until commit,
 * so concurrent posts queue up, and a rolled-back document gives its number back.
 */
@Injectable()
export class NumberingService {
  constructor(private readonly tx: TransactionManager) {}

  async next(
    factoryId: string,
    docType: DocumentType,
    date: Date = new Date(),
  ): Promise<{ number: number; year: number }> {
    const year = cairoYear(date);
    // Create the row on first use (two creators racing is fine: one insert wins, both then lock).
    await this.tx.client.$executeRaw`
      INSERT INTO doc_sequences (factory_id, doc_type, year, last_number)
      VALUES (${factoryId}::uuid, ${docType}::document_type, ${year}, 0)
      ON CONFLICT (factory_id, doc_type, year) DO NOTHING`;
    const rows = await this.tx.client.$queryRaw<{ last_number: number }[]>`
      SELECT last_number FROM doc_sequences
      WHERE factory_id = ${factoryId}::uuid AND doc_type = ${docType}::document_type AND year = ${year}
      FOR UPDATE`;
    const number = rows[0].last_number + 1;
    await this.tx.client.$executeRaw`
      UPDATE doc_sequences SET last_number = ${number}
      WHERE factory_id = ${factoryId}::uuid AND doc_type = ${docType}::document_type AND year = ${year}`;
    return { number, year };
  }
}
