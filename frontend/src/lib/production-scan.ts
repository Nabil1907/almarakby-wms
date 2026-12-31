import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import type { Named } from './name';
import { PROD_KEY, type Part } from './production';
import type {
  Board,
  BoardCard,
  BoardStage,
  ModelName,
  MoveKind,
  PartQty,
  Person,
} from './production-board';

/** The last time pieces came into a stage. */
export interface Arrival {
  id: string;
  kind: MoveKind;
  fromStageId: string | null;
  createdBy: Person;
  supervisor: Person | null;
  createdAt: string;
  canUndo: boolean;
}
export interface ScanAnswer {
  code: string;
  part: Part;
  seriesId: string;
  itemId: string;
  seriesNo: string;
  isClosed: boolean;
  factory: Named & { id: string };
  customer: (Named & { id: string }) | null;
  model: ModelName;
  colorHex: string | null;
  /** Everything the model is made of; both start with one press. */
  parts: Part[];
  mayMove: boolean;
  /** The stages this user answers for in the factory. */
  myStageIds: string[];
  /** The board with only this model's cards that hold the part. */
  board: Board;
  arrivals: Record<string, Arrival>;
}
/** A storekeeper is told only what waits for their count. */
export interface StoreAnswer {
  receive: string | null;
}

export const SCAN_KEY = [...PROD_KEY, 'scan'] as const;

export const useScan = (code: string) =>
  useQuery({
    queryKey: [...SCAN_KEY, code],
    queryFn: () => api<ScanAnswer | StoreAnswer>(`/production/scan/${encodeURIComponent(code)}`),
    staleTime: 0,
    refetchOnWindowFocus: 'always',
  });

/** For so long after pieces arrived, a scan by whoever received them only says that they are there. */
const JUST_ARRIVED_MS = 10 * 60_000;

export type ScanAction = 'none' | 'start' | 'receive' | 'handOver' | 'store';
/** A stage that holds pieces of the scanned card, and what this user can do with them. */
export interface Place {
  card: BoardCard;
  stage: BoardStage;
  next: BoardStage | undefined;
  /** Pieces of the scanned part. */
  qty: number;
  /** The user answers for this stage. */
  mine: boolean;
  action: ScanAction;
  /** The pieces came a moment ago: the action waits behind a plain button. */
  arrived: Arrival | null;
  /** At dressing, for whoever hands suits to the store: what the suits still wait for. */
  missing: PartQty;
}

/** Which button shows where. The one place that decides it. */
export function scanActions(a: ScanAnswer, now: number): Place[] {
  const mine = new Set(a.myStageIds);
  const places = a.board.cards.flatMap((card): Place[] => {
    const stage = a.board.stages.find((s) => s.id === card.stageId)!;
    const next = a.board.stages.find((s) => s.no === stage.no + 1);
    const qty = card.sizes.reduce((sum, s) => sum + (s[a.part] ?? 0), 0);
    if (qty === 0 && card.waiting === 0) return [];
    const place: Place = {
      card,
      stage,
      next,
      qty,
      mine: mine.has(stage.id),
      action: 'none',
      arrived: null,
      missing: {},
    };
    if (a.isClosed || !a.mayMove || qty === 0) return [place];
    // An owner or a manager answers for no stage, and may do what each stage does.
    const acts = place.mine || mine.size === 0;
    if (!card.started) return [{ ...place, action: acts ? 'start' : 'none' }];
    if (!acts) return [{ ...place, action: next && mine.has(next.id) ? 'receive' : 'none' }];
    const came = a.arrivals[card.id];
    const arrived =
      place.mine && came && now - Date.parse(came.createdAt) < JUST_ARRIVED_MS ? came : null;
    if (next) return [{ ...place, action: 'handOver', arrived }];
    return [
      {
        ...place,
        action: card.qty > 0 ? 'store' : 'none',
        arrived,
        missing: card.missing,
      },
    ];
  });
  return places.sort((x, y) => x.stage.no - y.stage.no);
}

/** The code in what a camera read, or null. Only the code is ever used: the rest of the address may be a stranger's. */
export function codeIn(text: string): string | null {
  try {
    const url = new URL(text);
    if (!/^https?:$/.test(url.protocol)) return null;
    return /^\/c\/([2-9A-HJKMNP-TV-Z]{8})\/?$/i.exec(url.pathname)?.[1].toUpperCase() ?? null;
  } catch {
    return null;
  }
}
