import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import { qs, type Paged, type Params } from './master-data';
import type { ItemRef, RefName } from './stock';

export type CountStatus = 'DRAFT' | 'PENDING_APPROVAL' | 'POSTED' | 'REJECTED' | 'CANCELLED';

export interface CountHead {
  id: string;
  docNo: string;
  status: CountStatus;
  round: number;
  factory: RefName;
  warehouse: RefName & { kind?: string; factoryId?: string };
  category: RefName | null;
  notes: string | null;
  createdAt: string;
  postedAt: string | null;
  createdBy: RefName;
  approval: { decision: string; reason: string | null } | null;
}
export interface CountRoll {
  id: string;
  rollId: string;
  code: string;
  lot: string | null;
  weightKg: string | null;
  location: string | null;
  toCount: boolean;
  /** Left the warehouse while it was being counted. */
  moved: boolean;
  found: boolean | null;
  measuredLength: string | null;
  systemLength?: string;
  difference?: string;
}
export interface CountLine {
  id: string;
  kind: 'ROLL' | 'QUANTITY';
  item: ItemRef;
  owner: RefName | null;
  toCount: boolean;
  countedQty: string | null;
  rolls: CountRoll[];
  systemQty?: string;
  difference?: string;
  differenceValueEgp?: string | null;
}
export interface CountDetail extends CountHead {
  /** The system's numbers are in the answer: only for who approves, and never while it is counted. */
  seesSystem: boolean;
  lines: CountLine[];
}
export interface CountEntries {
  lines: { lineId: string; countedQty: string | null }[];
  rolls: { rowId: string; found: boolean; measuredLength?: string }[];
  notes?: string;
}

export const useCounts = (params: Params) =>
  useQuery({
    queryKey: ['counts', 'list', params],
    queryFn: () => api<Paged<CountHead>>(`/counts${qs(params)}`),
    placeholderData: (p) => p,
  });
export const useCount = (id: string | undefined) =>
  useQuery({
    queryKey: ['counts', 'detail', id],
    queryFn: () => api<CountDetail>(`/counts/${id}`),
    enabled: !!id,
  });

export const openCount = (json: { warehouseId: string; categoryId?: string; notes?: string }) =>
  api<CountDetail>('/counts', { method: 'POST', json });
export const saveCount = (id: string, json: CountEntries) =>
  api<CountDetail>(`/counts/${id}/entries`, { method: 'PUT', json });
export const submitCount = (id: string, json: CountEntries) =>
  api<{ again: { lines: number; moved: number } | null; count: CountDetail }>(
    `/counts/${id}/submit`,
    { method: 'POST', json },
  );
export const addCountItem = (id: string, json: { itemId: string; ownerCustomerId?: string }) =>
  api<CountDetail>(`/counts/${id}/items`, { method: 'POST', json });
export const decideCount = (
  id: string,
  json: { decision: 'APPROVED' | 'REJECTED'; reason?: string },
) =>
  api<CountDetail & { skippedRolls?: string[] }>(`/counts/${id}/decide`, { method: 'POST', json });
export const recount = (id: string, reason: string) =>
  api<CountDetail>(`/counts/${id}/recount`, { method: 'POST', json: { reason } });
export const cancelCount = (id: string) => api(`/counts/${id}/cancel`, { method: 'POST' });

/** Refetches what a count changes: itself, stock and the tasks. */
export function useCountRefresh() {
  const qc = useQueryClient();
  return () =>
    Promise.all(
      [['counts'], ['stk'], ['me', 'tasks']].map((queryKey) => qc.invalidateQueries({ queryKey })),
    );
}
