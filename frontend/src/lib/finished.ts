import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { qs, useCategories, type ItemRow, type Paged, type Params } from './master-data';
import type { RefName } from './stock';

/** Every FINISHED-category item (style-color parents and their size SKUs), for pickers. */
export function useFinishedItems() {
  const { data: categories } = useCategories();
  const categoryId = categories?.find((c) => c.code === 'FINISHED')?.id;
  return useQuery({
    queryKey: ['finished', 'items', categoryId],
    queryFn: () => api<Paged<ItemRow>>(`/items${qs({ categoryId, pageSize: 1000 })}`),
    enabled: !!categoryId,
  });
}

// ───────────────────────────── series ─────────────────────────────

export interface SeriesRow {
  id: string;
  factoryId: string;
  factory: RefName;
  customerId: string | null;
  customer: RefName | null;
  customerFabricOrderId?: string | null;
  no: number;
  displayNo: string;
  isClosed: boolean;
  notes: string | null;
  createdAt: string;
}
export type VarianceReason = 'STILL_IN_PRODUCTION' | 'CUTTING_WASTE' | 'PRODUCTION_WASTE' | 'OTHER';
export interface SeriesReconciliationRow {
  itemId: string;
  item?: ItemRow;
  planned: number;
  received: number;
  unexplained: number;
  explained: { reason: VarianceReason; qty: number }[];
  /** Suits that can no longer be completed because pieces were ruined, and that nobody recorded yet. */
  suggestedWaste: number;
}
/** Fabric cut for a series; `outstanding` is still at cutting. */
export interface SeriesFabricRow {
  itemId: string;
  item?: ItemRow;
  issued: string;
  returned: string;
  consumed: string;
  outstanding: string;
}
export interface SeriesDetail extends SeriesRow {
  reconciliation: SeriesReconciliationRow[];
  fabric: SeriesFabricRow[];
}

export function useSeriesList(params: Params) {
  return useQuery({
    queryKey: ['series', 'list', params],
    queryFn: () => api<SeriesRow[]>(`/series${qs(params)}`),
  });
}
export function useSeries(id: string | undefined) {
  return useQuery({
    queryKey: ['series', 'detail', id],
    queryFn: () => api<SeriesDetail>(`/series/${id}`),
    enabled: !!id,
  });
}
export const openSeries = (dto: {
  factoryId: string;
  customerId?: string | null;
  /** The series is cut from this order: it takes the order's customer and number. */
  customerFabricOrderId?: string | null;
  notes?: string;
  plan?: { itemId: string; plannedQty: number }[];
}) => api<SeriesRow>('/series', { method: 'POST', json: dto });
export const setSeriesPlan = (id: string, plan: { itemId: string; plannedQty: number }[]) =>
  api<SeriesDetail>(`/series/${id}/plan`, { method: 'PUT', json: { plan } });
export const recordSeriesVariance = (
  id: string,
  dto: {
    itemId: string;
    reason: VarianceReason | 'FABRIC_CONSUMED';
    qty: number;
    note?: string;
  },
) => api(`/series/${id}/variances`, { method: 'POST', json: dto });
export const closeSeries = (id: string) => api(`/series/${id}/close`, { method: 'POST' });

// ───────────────────────────── finished receipts ─────────────────────────────

export interface FinishedReceiptLine {
  id: string;
  lineNo: number;
  itemId: string;
  item: ItemRow;
  qtyActual: string;
}
export interface FinishedReceiptRow {
  id: string;
  docNo: string | null;
  status: string;
  factoryId: string;
  factory: RefName;
  warehouseId: string;
  warehouse: RefName;
  seriesId: string;
  series: SeriesRow;
  paperSerialNo: string | null;
  notes: string | null;
  createdAt: string;
  createdBy: RefName;
}
export interface FinishedReceiptDetail extends FinishedReceiptRow {
  lines: FinishedReceiptLine[];
}

export function useFinishedReceipts(params: Params) {
  return useQuery({
    queryKey: ['finished-receipts', 'list', params],
    queryFn: () => api<Paged<FinishedReceiptRow>>(`/finished/receipts${qs(params)}`),
  });
}
export function useFinishedReceipt(id: string | undefined) {
  return useQuery({
    queryKey: ['finished-receipts', 'detail', id],
    queryFn: () => api<FinishedReceiptDetail>(`/finished/receipts/${id}`),
    enabled: !!id,
  });
}
export const createFinishedReceipt = (dto: {
  factoryId: string;
  warehouseId: string;
  seriesId: string;
  paperSerialNo?: string;
  notes?: string;
  lines: { itemId: string; qty: string }[];
}) => api<FinishedReceiptDetail>('/finished/receipts', { method: 'POST', json: dto });
export const reverseFinishedReceipt = (id: string, reason: string) =>
  api(`/finished/receipts/${id}/reverse`, { method: 'POST', json: { reason } });

// ───────────────────────────── finished issues (the set builder) ─────────────────────────────

export interface SetBuildResult {
  weights: Record<string, number>;
  setsBuilt: number;
  totalPieces: number;
  leftover: Record<string, number>;
}
export interface ProposeBatchResult extends SetBuildResult {
  stockBySize: Record<string, number>;
  itemIdBySize: Record<string, string>;
  /** The whole size grid, sizes the style does not come in included. */
  sizes: string[];
}

export const proposeBatch = (dto: {
  warehouseId: string;
  itemId: string;
  targetSets: number;
  maxPerSize?: number;
}) => api<ProposeBatchResult>('/finished/issues/propose', { method: 'POST', json: dto });

export interface FinishedIssueRow {
  id: string;
  docNo: string | null;
  status: string;
  factoryId: string;
  factory: RefName;
  warehouseId: string;
  warehouse: RefName;
  salesOrderId: string;
  salesOrder: { customer: RefName };
  createdAt: string;
  createdBy: RefName;
  invoice: { id: string; status: string } | null;
}
export interface FinishedIssueDetail extends FinishedIssueRow {
  lines: { id: string; itemId: string; item: ItemRow; qtyActual: string }[];
}

export function useFinishedIssues(params: Params, enabled = true) {
  return useQuery({
    queryKey: ['finished-issues', 'list', params],
    queryFn: () => api<Paged<FinishedIssueRow>>(`/finished/issues${qs(params)}`),
    enabled,
  });
}
export function useFinishedIssue(id: string | undefined) {
  return useQuery({
    queryKey: ['finished-issues', 'detail', id],
    queryFn: () => api<FinishedIssueDetail>(`/finished/issues/${id}`),
    enabled: !!id,
  });
}
export const createFinishedIssue = (dto: {
  factoryId: string;
  warehouseId: string;
  salesOrderId: string;
  recipientDocNo?: string;
  notes?: string;
  lines: {
    salesOrderLineId: string;
    itemId: string;
    sets?: number;
    sizes: Record<string, number>;
  }[];
}) => api<FinishedIssueDetail>('/finished/issues', { method: 'POST', json: dto });
export const reverseFinishedIssue = (id: string, reason: string) =>
  api(`/finished/issues/${id}/reverse`, { method: 'POST', json: { reason } });
