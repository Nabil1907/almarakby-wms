import { Injectable } from '@nestjs/common';
import { cairoYear } from './numbering.service';
import { DocSequenceRepository, type GlobalSequenceKind } from './doc-sequence.repository';

/**
 * Company-wide (not per-factory) document numbers: customer orders (`O-26/14`) and invoices
 * (`I-26/7`). Same locking pattern as `NumberingService`/`doc_sequences`, but on `global_sequences`
 * since these documents aren't scoped to one factory.
 */
@Injectable()
export class GlobalNumberingService {
  constructor(private readonly sequences: DocSequenceRepository) {}

  async next(
    kind: GlobalSequenceKind,
    date: Date = new Date(),
  ): Promise<{ number: number; year: number }> {
    const year = cairoYear(date);
    const number = (await this.sequences.lockGlobalSequence(kind, year)) + 1;
    await this.sequences.saveGlobalLastNumber(kind, year, number);
    return { number, year };
  }
}

/** `O-26/14`, `I-26/7`. */
export function formatGlobalDocNo(letter: 'O' | 'I', year: number, number: number): string {
  const yy = String(year % 100).padStart(2, '0');
  return `${letter}-${yy}/${number}`;
}
