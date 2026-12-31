import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import { newId } from './new-id';
import { qs } from './master-data';
import {
  PROD_KEY,
  type Part,
  type Step,
  type Workstation,
  type WorkstationKind,
} from './production';
import type { ModelName } from './production-board';

export interface Week {
  /** Saturday, `2026-12-19`. */
  from: string;
  /** Friday. */
  to: string;
  isCurrent: boolean;
}
export interface Maker {
  id: string;
  name: string;
  qty: number;
}
export interface SheetCell {
  qty: number;
  before: number;
  /** Who made this week's pieces, only when it was more than one craftsman. */
  makers?: Maker[];
}
export interface SheetRow {
  workstation: {
    id: string;
    code: string;
    kind: WorkstationKind;
    worker: { id: string; name: string } | null;
  };
  step: { id: string; nameAr: string; nameEn: string };
  stepNo: number | null;
  /** False once the machine stopped or has another step: its count can only go down. */
  open: boolean;
  cells: Record<string, SheetCell>;
}
export interface Sheet {
  seriesId: string;
  itemId: string;
  isClosed: boolean;
  sizes: { itemId: string; size: string; reached: number; required: number }[];
  rows: SheetRow[];
  /** All weeks and machines, by step and size. */
  done: Record<string, Record<string, number>>;
}
export interface SheetModel {
  seriesId: string;
  itemId: string;
  /** Some of its pieces are in the stage now. */
  here: boolean;
  seriesNo: string;
  colorHex: string | null;
  model: ModelName;
}
export interface Weekly {
  week: Week;
  models: SheetModel[];
  sheet: Sheet | null;
}
export interface Share {
  factoryId: string;
  workstation: { id: string; code: string; kind: WorkstationKind };
  step: Pick<Step, 'id' | 'stageId' | 'part' | 'nameAr' | 'nameEn'>;
  worker: { id: string; name: string };
  qty: number;
}

export interface SheetQuery {
  factoryId: string;
  stageId: string;
  part: Part;
  week?: string;
  seriesId?: string;
  itemId?: string;
}

const WEEKLY = [...PROD_KEY, 'weekly'] as const;
const SUMMARY = [...PROD_KEY, 'summary'] as const;

export const useWeekly = (q: SheetQuery | null) =>
  useQuery({
    queryKey: [...WEEKLY, q],
    queryFn: () => api<Weekly>(`/production/output/weekly${qs({ ...q })}`),
    enabled: !!q,
    staleTime: 0,
    refetchOnWindowFocus: 'always',
    // The last sheet stays until the next one is here, so the page does not jump.
    placeholderData: (before) => before,
  });

export const useOutputSummary = (week?: string) =>
  useQuery({
    queryKey: [...SUMMARY, week ?? ''],
    queryFn: () =>
      api<{ week: Week; shares: Share[] }>(`/production/output/summary${qs({ week })}`),
    staleTime: 0,
  });

export interface OutputLine {
  itemId: string;
  qty: number;
  /** Whose pieces go, for a lower number on a box that several craftsmen made. */
  takeFrom?: { workerId: string; qty: number }[];
}
export interface SaveOutput {
  workstationId: string;
  stepId: string;
  seriesId: string;
  itemId: string;
  week: string;
  reason: string | null;
  lines: OutputLine[];
}

/**
 * The week's total of some sizes on a machine. The screen shows the sheet the server answers with. Saves are sent one
 * after the other, so an early answer never covers a later one.
 */
export function useSaveOutput(q: SheetQuery | null) {
  const qc = useQueryClient();
  return useMutation({
    scope: { id: 'production-output' },
    mutationFn: (body: SaveOutput) =>
      api<Sheet>('/production/output', {
        method: 'POST',
        json: { ...body, clientRequestId: newId() },
      }),
    onSuccess: (sheet, body) => {
      qc.setQueryData<Weekly>([...WEEKLY, q], (old) =>
        old?.sheet && old.sheet.seriesId === body.seriesId && old.sheet.itemId === body.itemId
          ? { ...old, sheet }
          : old,
      );
      void qc.invalidateQueries({ queryKey: SUMMARY });
      void qc.invalidateQueries({ queryKey: [...PROD_KEY, 'board'] });
    },
    onError: () => qc.invalidateQueries({ queryKey: WEEKLY }),
  });
}

/** Who is on a machine from now on; null for nobody. */
export function useSetWorker() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, workerId }: { id: string; workerId: string | null }) =>
      api<Workstation>(`/production/workstations/${id}/worker`, {
        method: 'PUT',
        json: { workerId },
      }),
    onSettled: () => qc.invalidateQueries({ queryKey: PROD_KEY }),
  });
}

const DAY = 86_400_000;
/** The same date some days later or earlier. */
export const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
