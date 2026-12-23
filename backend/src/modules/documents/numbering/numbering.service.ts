import { Injectable } from '@nestjs/common';
import type { DocumentType } from '@prisma/client';
import { DocSequenceRepository } from './doc-sequence.repository';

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
  constructor(private readonly sequences: DocSequenceRepository) {}

  async next(
    factoryId: string,
    docType: DocumentType,
    date: Date = new Date(),
  ): Promise<{ number: number; year: number }> {
    const year = cairoYear(date);
    const number = (await this.sequences.lockSequence(factoryId, docType, year)) + 1;
    await this.sequences.saveLastNumber(factoryId, docType, year, number);
    return { number, year };
  }
}
