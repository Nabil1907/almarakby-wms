import Decimal from 'decimal.js';
import type { TransferDetail } from './transfer.repository';

type Line = TransferDetail['lines'][number];
const D = (v: unknown) => new Decimal(String(v ?? 0));

/** What was sent on a roll row; a transfer sent before that was recorded still has it on the roll itself. */
const sentOf = (r: Line['rolls'][number]) => D(r.sentLength ?? r.roll?.remainingLength);

/** What of a line is still on the road: 0 once it all arrived, was written off, or went back. */
export function outstandingOf(line: Line): Decimal {
  if (line.diffDecision === 'LOST' || line.diffDecision === 'SENT_BACK') return new Decimal(0);
  const left = line.rolls.length
    ? line.rolls.reduce((s, r) => s.plus(sentOf(r)).minus(D(r.receivedLength)), new Decimal(0))
    : D(line.qtySent).minus(D(line.qtyReceived));
  return Decimal.max(0, left);
}

export const openLines = (lines: Line[]) => lines.filter((l) => outstandingOf(l).gt(0));
