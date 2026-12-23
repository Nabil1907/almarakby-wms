import { Injectable } from '@nestjs/common';
import { TransactionManager } from '../../../prisma/transaction-manager';
import { cairoYear } from './numbering.service';

export type GlobalSequenceKind = 'ORDER' | 'INVOICE';

/**
 * Company-wide (not per-factory) document numbers: customer orders (`O-26/14`) and invoices
 * (`I-26/7`). Same locking pattern as `NumberingService`/`doc_sequences`, but on `global_sequences`
 * since these documents aren't scoped to one factory.
 */
@Injectable()
export class GlobalNumberingService {
  constructor(private readonly tx: TransactionManager) {}

  async next(
    kind: GlobalSequenceKind,
    date: Date = new Date(),
  ): Promise<{ number: number; year: number }> {
    const year = cairoYear(date);
    await this.tx.client.$executeRaw`
      INSERT INTO global_sequences (kind, year, last_number)
      VALUES (${kind}, ${year}, 0)
      ON CONFLICT (kind, year) DO NOTHING`;
    const rows = await this.tx.client.$queryRaw<{ last_number: number }[]>`
      SELECT last_number FROM global_sequences WHERE kind = ${kind} AND year = ${year} FOR UPDATE`;
    const number = rows[0].last_number + 1;
    await this.tx.client
      .$executeRaw`UPDATE global_sequences SET last_number = ${number} WHERE kind = ${kind} AND year = ${year}`;
    return { number, year };
  }
}

/** `O-26/14`, `I-26/7`. */
export function formatGlobalDocNo(letter: 'O' | 'I', year: number, number: number): string {
  const yy = String(year % 100).padStart(2, '0');
  return `${letter}-${yy}/${number}`;
}
