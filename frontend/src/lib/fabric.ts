import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { formatQty } from './format';
import { qs, type ItemRow, type Paged, type Params, type Party } from './master-data';
import type { RefName, RollRow } from './stock';

// ───────────────────────────── papers (one shape for all fabric documents) ─────────────────────────────

export type FabricIssueKind = 'TO_CUTTING' | 'SOLD' | 'OUTSIDE_MAKER' | 'BACK_TO_CUSTOMER';
export const ISSUE_KINDS: FabricIssueKind[] = [
  'TO_CUTTING',
  'SOLD',
  'OUTSIDE_MAKER',
  'BACK_TO_CUSTOMER',
];
export type ReturnReason = 'DEFECT' | 'WRONG_COLOR' | 'SHORT_LENGTH' | 'OTHER';
export const RETURN_REASONS: ReturnReason[] = ['DEFECT', 'WRONG_COLOR', 'SHORT_LENGTH', 'OTHER'];

export interface PaperLine {
  id: string;
  itemId: string;
  item: ItemRow;
  toItem?: ItemRow | null;
  qtyActual: string | null;
  reason: string | null;
  /** Customers' goods: whose they are. */
  ownerCustomer?: RefName | null;
  rolls: {
    id: string;
    actualLength: string | null;
    roll: { id: string; code: string; originalLength: string; remainingLength: string } | null;
  }[];
}
export interface Paper {
  id: string;
  docNo: string | null;
  status: string;
  factoryId: string;
  factory: RefName;
  warehouseId: string;
  warehouse: RefName;
  createdAt: string;
  createdById: string;
  createdBy: { id: string; fullNameAr: string; fullNameEn: string | null };
  notes: string | null;
  lines: PaperLine[];
  approvals?: {
    id: string;
    decision: 'PENDING' | 'APPROVED' | 'REJECTED';
    reason: string | null;
  }[];
  series?: { id: string; no: number; factory: RefName & { seriesPrefix?: string } } | null;
}
export interface FabricIssue extends Paper {
  fabricIssueKind: FabricIssueKind;
  customer: RefName | null;
  workshop: RefName | null;
  paperSerialNo: string | null;
  recipientDocNo: string | null;
}
export interface SupplierReturn extends Paper {
  supplier: RefName | null;
}
/** A customer return or a scrap note: posted only by the owner's approval. */
export interface GoodsNote extends Paper {
  customer: RefName | null;
  issue: { id: string; type: string; docNo: string | null } | null;
  /** Only on the opened note. */
  photos?: number;
  value?: { costValueEgp?: string | null; salesValueEgp?: string | null };
}
export const CUSTOMER_RETURN_REASONS = [
  'DEFECT',
  'WRONG_SIZE',
  'WRONG_COLOR',
  'NOT_ORDERED',
  'OTHER',
] as const;
export const SCRAP_REASONS = ['TORN', 'STAINED', 'WATER', 'LEFTOVER', 'OTHER'] as const;

/** A posted sale that goods can come back from, and what is still out of each line. */
export interface SoldIssueRow {
  id: string;
  docNo: string | null;
  type: 'FABRIC_ISSUE' | 'FINISHED_ISSUE';
  factoryId: string;
  customer: RefName | null;
  createdAt: string;
}
export interface SoldIssue extends SoldIssueRow {
  lines: {
    id: string;
    item: ItemRow;
    sold: string | null;
    returnable: string | null;
    rolls: { rollId: string; code: string; sold: string; returnable: string }[];
  }[];
}
export const useSoldIssues = (q: string) =>
  useQuery({
    queryKey: ['customer-returns', 'sold', q],
    queryFn: () => api<SoldIssueRow[]>(`/customer-returns/sold-issues${qs({ q })}`),
    placeholderData: (p) => p,
  });
export const useSoldIssue = (id: string) =>
  useQuery({
    queryKey: ['customer-returns', 'sold-one', id],
    queryFn: () => api<SoldIssue>(`/customer-returns/sold-issues/${id}`),
    enabled: !!id,
  });

/** What a roll row moved: the recorded length, or the whole roll while the paper still waits. */
export const rollRowLength = (r: PaperLine['rolls'][number]) =>
  Number(r.actualLength ?? r.roll?.remainingLength ?? 0);
export const lineTotal = (l: PaperLine) =>
  l.rolls.length > 0
    ? Math.round(l.rolls.reduce((s, r) => s + rollRowLength(r), 0) * 1000) / 1000
    : Number(l.qtyActual ?? 0);
/** Older papers were posted without the roll's length: a dash, never a false zero. */
export const showLength = (n: number) => (n > 0 ? formatQty(n) : '—');
export const paperTotal = (p: Paper) =>
  showLength(Math.round(p.lines.reduce((s, l) => s + lineTotal(l), 0) * 1000) / 1000);

/** The API paths of the fabric papers; each is a query key too. */
export type PaperPath =
  | 'fabric-issues'
  | 'cutting-returns'
  | 'supplier-returns'
  | 'reclassifications'
  | 'customer-returns'
  | 'scrap';

export function usePapers<T extends Paper>(path: PaperPath, params: Params, enabled = true) {
  return useQuery({
    queryKey: [path, 'list', params],
    queryFn: () => api<Paged<T>>(`/${path}${qs(params)}`),
    enabled,
    placeholderData: (p) => p,
  });
}
export function usePaper<T extends Paper>(path: PaperPath, id: string | undefined) {
  return useQuery({
    queryKey: [path, 'detail', id],
    queryFn: () => api<T>(`/${path}/${id}`),
    enabled: !!id,
  });
}
export const createPaper = <T extends Paper>(path: PaperPath, json: unknown) =>
  api<T>(`/${path}`, { method: 'POST', json });
export const decidePaper = (
  path: PaperPath,
  id: string,
  json: { decision: 'APPROVED' | 'REJECTED'; reason?: string },
) => api(`/${path}/${id}/decide`, { method: 'POST', json });
export const reversePaper = (path: PaperPath, id: string, reason: string) =>
  api(`/${path}/${id}/reverse`, { method: 'POST', json: { reason } });

/** Everything a fabric paper can change: stock, rolls, series, orders and the tasks. */
export const FABRIC_KEYS = [
  ['fabric-issues'],
  ['cutting-returns'],
  ['supplier-returns'],
  ['reclassifications'],
  ['customer-returns'],
  ['scrap'],
  ['invoices'],
  ['fabric-orders'],
  ['series'],
  ['stk'],
  ['me', 'tasks'],
];

// ───────────────────────────── customer fabric orders ─────────────────────────────

export interface FabricOrderRow {
  id: string;
  displayNo: string;
  factoryId: string;
  factory: RefName;
  customerId: string;
  customer: RefName;
  model: string | null;
  notes: string | null;
  status: 'OPEN' | 'CLOSED';
  createdAt: string;
  lines: { itemId: string; item: ItemRow }[];
}
export interface FabricOrderDetail extends Omit<FabricOrderRow, 'lines'> {
  lines: {
    id: string;
    itemId: string;
    item: ItemRow;
    supplierColorNo: string | null;
    expectedMeters: string | null;
    received: string;
    issuedToCutting: string;
    returnedFromCutting: string;
    issuedOtherwise: string;
    remaining: string;
    remainingRolls: { id: string; code: string; remainingLength: string }[];
  }[];
}
export function useFabricOrders(params: Params, enabled = true) {
  return useQuery({
    queryKey: ['fabric-orders', 'list', params],
    queryFn: () => api<Paged<FabricOrderRow>>(`/customer-fabric-orders${qs(params)}`),
    enabled,
    placeholderData: (p) => p,
  });
}
export function useFabricOrder(id: string | undefined) {
  return useQuery({
    queryKey: ['fabric-orders', 'detail', id],
    queryFn: () => api<FabricOrderDetail>(`/customer-fabric-orders/${id}`),
    enabled: !!id,
  });
}
export const createFabricOrder = (json: unknown) =>
  api<FabricOrderDetail>('/customer-fabric-orders', { method: 'POST', json });
export const closeFabricOrder = (id: string) =>
  api(`/customer-fabric-orders/${id}/close`, { method: 'POST' });

// ───────────────────────────── makers, unclassified, designs ─────────────────────────────

export const useMakers = (enabled = true) =>
  useQuery({
    queryKey: ['md', 'makers'],
    queryFn: () => api<Paged<Party>>(`/workshops${qs({ kind: 'OUTSIDE_MAKER', pageSize: 200 })}`),
    enabled,
  });

export const useUnclassified = () =>
  useQuery({
    queryKey: ['stk', 'unclassified'],
    queryFn: () => api<{ rolls: number; totalLength: string }>('/stock/unclassified'),
  });

/**
 * Rolls of one item in one store that a paper may take: the company's (`none`) and, when named, one
 * customer's. Unclassified rolls are left out: they need a code of their own first. So are weighed rolls
 * whose length is still pending: they need a length.
 */
export const usePickableRolls = (itemId: string, warehouseId: string, owners: string[]) =>
  useQuery({
    queryKey: ['stk', 'rolls', 'pick', itemId, warehouseId, owners],
    queryFn: async () => {
      const pages = await Promise.all(
        owners.map((owner) =>
          api<Paged<RollRow & { ownerUnknown?: boolean }>>(
            `/rolls${qs({ itemId, warehouseId, owner, status: 'AVAILABLE', pageSize: 200 })}`,
          ),
        ),
      );
      return pages.flatMap((p) => p.items).filter((r) => !r.ownerUnknown && !r.lengthPending);
    },
    enabled: !!itemId && !!warehouseId && owners.length > 0,
  });

export interface DesignRow {
  id: string;
  serialNo: number;
  supplierDesignNo: string;
  supplier: RefName | null;
  metersPerKg: string | null;
  notes: string | null;
  itemsUsing: number;
}
export const useDesigns = (params: Params) =>
  useQuery({
    queryKey: ['designs', params],
    queryFn: () => api<Paged<DesignRow>>(`/designs${qs(params)}`),
    placeholderData: (p) => p,
  });
/** Our number for a design, as it is written in fabric codes. */
export const designNo = (serialNo: number) => String(serialNo).padStart(3, '0');
