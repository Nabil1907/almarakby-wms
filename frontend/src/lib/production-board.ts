import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { S } from '../i18n';
import { api } from './api';
import type { Named } from './name';
import { newId } from './new-id';
import { PROD_KEY, type Part, type Stage } from './production';

export interface Person extends Named {
  id: string;
  fullNameAr: string;
  fullNameEn: string | null;
}
export type BoardStage = Omit<Stage, 'steps'>;
export type PartQty = Partial<Record<Part, number>>;
export interface CardSize extends PartQty {
  itemId: string;
  size: string;
}
export interface ModelName {
  code: string;
  base: { nameAr: string; nameEn: string };
  variantNameAr: string;
  variantNameEn: string;
}
export interface WaitingHandover {
  id: string;
  qty: number;
  warehouse: Named & { id: string };
  createdAt: string;
  createdBy: Person;
}
export interface BoardCard {
  id: string;
  seriesId: string;
  itemId: string;
  stageId: string;
  parts: Part[];
  started: boolean;
  qty: number;
  sizes: CardSize[];
  supervisor: Person | null;
  since: string | null;
  days: number;
  lateDays: number;
  missing: PartQty;
  /** Suits handed to the store and not counted yet; not in `qty` or `sizes`. */
  waiting: number;
  handovers: WaitingHandover[];
  /** The first step of the stage that is not finished. */
  step: { no: number; of: number; nameAr: string; nameEn: string; open: number } | null;
  seriesNo: string;
  factoryId: string;
  colorHex: string | null;
  model: ModelName;
}
export interface Board {
  stages: BoardStage[];
  supervisors: { stageId: string; factoryId: string; user: Person }[];
  /** Finished goods stores that suits can be handed to. */
  stores: (Named & { id: string; factoryId: string })[];
  cards: BoardCard[];
}

export type MoveKind = 'START' | 'FORWARD' | 'BACK' | 'ADJUST' | 'WASTE' | 'TO_STORE' | 'REVERSAL';
export interface CardMove {
  id: string;
  part: Part;
  kind: MoveKind;
  fromStageId: string | null;
  toStageId: string | null;
  qty: number;
  lines: { itemId: string; qty: number }[];
  note: string | null;
  supervisor: Person | null;
  createdBy: Person;
  createdAt: string;
  undone: boolean;
  reversesMoveId: string | null;
  canUndo: boolean;
}
export interface StageLine {
  part: Part;
  count: number;
  here: number;
  receivedAt: string | null;
  deliveredAt: string | null;
  partial: boolean;
  returned: boolean;
  supervisor: Person | null;
  notes: string[];
}
export interface ProductionCard {
  seriesId: string;
  itemId: string;
  seriesNo: string;
  isClosed: boolean;
  factory: Named & { id: string };
  customer: (Named & { id: string }) | null;
  colorHex: string | null;
  model: ModelName;
  started: boolean;
  parts: Part[];
  sizes: { itemId: string; size: string; planned: number; cut: PartQty }[];
  stages: BoardStage[];
  lines: { stageId: string; lines: StageLine[] }[];
  waiting: WaitingHandover[];
  moves: CardMove[];
}

const BOARD_KEY = [...PROD_KEY, 'board'] as const;

/** Also asked again when the window comes back: others are moving the same pieces. */
export const useBoard = (enabled = true) =>
  useQuery({
    enabled,
    queryKey: BOARD_KEY,
    queryFn: () => api<Board>('/production/board'),
    refetchOnWindowFocus: 'always',
  });
export const useProductionCard = (seriesId: string, itemId: string) =>
  useQuery({
    queryKey: [...PROD_KEY, 'card', seriesId, itemId],
    queryFn: () => api<ProductionCard>(`/production/cards/${seriesId}/${itemId}`),
    staleTime: 0,
  });

/** The oldest first; what has not started waits at the end. The same order as the server's. */
const oldestFirst = (a: BoardCard, b: BoardCard) =>
  (a.since ? Date.parse(a.since) : Infinity) - (b.since ? Date.parse(b.since) : Infinity) ||
  a.seriesNo.localeCompare(b.seriesNo, 'en', { numeric: true }) ||
  a.id.localeCompare(b.id);

interface Answer {
  seriesId: string;
  itemId: string;
  cards: BoardCard[];
}

/** Puts the server's cards of one model in place of the ones on the screen. */
export function applyAnswer(qc: QueryClient, a: Answer) {
  qc.setQueryData<Board>(
    BOARD_KEY,
    (board) =>
      board && {
        ...board,
        cards: [
          ...board.cards.filter((c) => c.seriesId !== a.seriesId || c.itemId !== a.itemId),
          ...a.cards,
        ].sort(oldestFirst),
      },
  );
}

/**
 * A change of where the pieces are. Pressing twice, or again after a lost answer, sends the same id, so it is one
 * move; changing anything in the form makes it a new one.
 */
export function useProductionChange(onDone?: (a: Answer) => void) {
  const qc = useQueryClient();
  const last = useRef({ body: '', id: '' });
  return useMutation({
    // Without internet it fails and says so, instead of waiting in silence.
    networkMode: 'always',
    mutationFn: ({ path, body }: { path: string; body: object }) => {
      const text = `${path} ${JSON.stringify(body)}`;
      if (last.current.body !== text) last.current = { body: text, id: newId() };
      const press = /\/(undo|cancel)$/.test(path) ? {} : { clientRequestId: last.current.id };
      return api<Answer>(`/production${path}`, { method: 'POST', json: { ...body, ...press } });
    },
    onSuccess: (answer) => {
      last.current = { body: '', id: '' };
      applyAnswer(qc, answer);
      void qc.invalidateQueries({ queryKey: [...PROD_KEY, 'card'] });
      for (const key of [['series'], ['finished-receipts'], ['stk']])
        void qc.invalidateQueries({ queryKey: key });
      onDone?.(answer);
    },
    // "The count changed": show what is there now.
    onError: () => qc.invalidateQueries({ queryKey: PROD_KEY }),
  });
}

/** "24 جاكت", "10 بدلة": pieces of one part, or whole suits. */
export const piecesOf = (n: number, parts: readonly Part[]) =>
  S.prod.pcs[parts.length > 1 ? 'SUIT' : parts[0]](n);

/** The link that opens a production card on the board. */
export const cardLink = (seriesId: string, itemId: string) =>
  `/production?open=${seriesId}_${itemId}`;
