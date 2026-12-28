import type { ProductionPart } from '@prisma/client';
import type { MoveRow } from './production-move.repository';
import { PARTS } from './production-board';

export interface StageLine {
  part: ProductionPart;
  /** Pieces that reached the stage and are here, further on, or were ruined on the way. */
  count: number;
  here: number;
  receivedAt: Date | null;
  deliveredAt: Date | null;
  /** Some were delivered and some are still here. */
  partial: boolean;
  /** Some pieces were sent back into this stage. */
  returned: boolean;
  supervisor: MoveRow['supervisor'];
  notes: string[];
}

const total = (m: MoveRow) => m.lines.reduce((s, l) => s + l.qty, 0);

/** Neither an undone move nor the one that undid it says anything about the pieces. */
export const effective = (moves: MoveRow[]) =>
  moves.filter((m) => m.kind !== 'REVERSAL' && !m.reversedBy);

/**
 * The last move that touched the place where this one left its pieces. Only that one can be undone: after any later
 * move there, nobody can say which pieces are meant.
 */
export function isUndoable(move: MoveRow, moves: MoveRow[]): boolean {
  if (move.kind === 'REVERSAL' || move.kind === 'TO_STORE' || move.reversedBy) return false;
  const place = move.toStageId ?? move.fromStageId;
  return !effective(moves).some(
    (m) =>
      m.part === move.part &&
      m.seq > move.seq &&
      (m.toStageId === place || m.fromStageId === place),
  );
}

/** The paper production card: for each stage a line for the jacket and one for the trousers. */
export function stageLines(
  stages: { id: string; no: number }[],
  parts: ProductionPart[],
  all: MoveRow[],
  balances: { part: ProductionPart; stageId: string; qty: number }[],
): { stageId: string; lines: StageLine[] }[] {
  const moves = effective(all);
  const order = [...stages].sort((a, b) => a.no - b.no);
  const noOf = new Map(order.map((s) => [s.id, s.no]));
  const last = Math.max(...order.map((s) => s.no));
  return order.map((stage) => ({
    stageId: stage.id,
    lines: PARTS.filter((p) => parts.includes(p)).map((part) => {
      const mine = moves.filter((m) => m.part === part);
      const arrivals = mine.filter((m) => m.toStageId === stage.id);
      const departures = mine.filter(
        (m) =>
          m.fromStageId === stage.id &&
          (m.kind === 'TO_STORE' || (m.kind === 'FORWARD' && !!m.toStageId)),
      );
      const here = balances
        .filter((b) => b.part === part && b.stageId === stage.id)
        .reduce((s, b) => s + b.qty, 0);
      // Now here or further on, delivered to the store, or ruined here or further on.
      const reached =
        balances
          .filter((b) => b.part === part && noOf.get(b.stageId)! >= stage.no)
          .reduce((s, b) => s + b.qty, 0) +
        mine
          .filter((m) => m.kind === 'TO_STORE' || m.kind === 'WASTE')
          .filter((m) => (m.kind === 'TO_STORE' ? last : noOf.get(m.fromStageId!)!) >= stage.no)
          .reduce((s, m) => s + total(m), 0);
      const arrived = arrivals.reduce((s, m) => s + total(m), 0);
      const receipts = arrivals.filter((m) => m.kind !== 'ADJUST');
      return {
        part,
        // Pieces that skipped the stage never came to it.
        count: Math.min(reached, arrived),
        here,
        receivedAt: receipts[0]?.createdAt ?? null,
        deliveredAt: departures.at(-1)?.createdAt ?? null,
        partial: departures.length > 0 && here > 0,
        returned: arrivals.some((m) => m.kind === 'BACK'),
        supervisor: receipts.at(-1)?.supervisor ?? null,
        // A note belongs to the stage of whoever wrote it: the one that handed over.
        notes: mine
          .filter((m) => m.note && (m.fromStageId ?? m.toStageId) === stage.id)
          .map((m) => m.note!),
      };
    }),
  }));
}
