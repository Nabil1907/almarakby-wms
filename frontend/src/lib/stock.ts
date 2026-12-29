import { useQuery } from '@tanstack/react-query';
import { S } from '../i18n';
import { api, API_URL, ApiError, getAccessToken } from './api';
import { useAuth } from './auth-store';
import type { OwnedItem } from './item-owner';
import { qs, type Paged, type Params } from './master-data';
import { useItemName, type Named } from './name';
import type { Tone } from './statuses';

export interface RefName extends Named {
  id: string;
  code?: string;
}
export interface ItemRef extends Named {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  variantNameAr: string;
  variantNameEn: string;
  colorHex: string | null;
  baseId: string;
  baseCode: string;
  origin: string | null;
  customer?: OwnedItem['customer'];
  fabricOrigin?: OwnedItem['fabricOrigin'];
  category: RefName & { code: string; trackingMode: 'ROLL' | 'QUANTITY' };
  unit: RefName & { code: string };
}
export interface DocRef {
  id: string;
  type: string;
  status: string;
  docNo: string | null;
}
export interface UserRef extends Named {
  id?: string;
}

export interface StockRow {
  kind: 'item' | 'base';
  itemId?: string;
  baseId?: string;
  code: string;
  balance: string | number;
  rollCount: number;
  minQty: string | number | null;
  belowMin: boolean;
  value?: string | number;
  valueComplete?: boolean;
  variants?: number;
  // item rows spread the item ref; base rows carry the base's own fields
  nameAr: string;
  nameEn: string;
  variantNameAr?: string;
  variantNameEn?: string;
  colorHex?: string | null;
  origin?: string | null;
  customer?: OwnedItem['customer'];
  fabricOrigin?: OwnedItem['fabricOrigin'];
  category: RefName & { code: string };
  unit: RefName & { code: string };
}
export interface FactoryValue extends Named {
  factoryId: string;
  code: string;
  value?: string | number;
  valueComplete?: boolean;
  unpricedItems?: number;
}
export interface StockPage extends Paged<StockRow> {
  factoryValues: FactoryValue[];
}

export interface RollRow {
  id: string;
  code: string;
  item: ItemRef;
  itemId: string;
  warehouse: RefName;
  warehouseId: string;
  factoryId: string;
  location: RefName | null;
  lot: string | null;
  supplierLength: string | null;
  originalLength: string;
  remainingLength: string;
  isPartial: boolean;
  status: 'AVAILABLE' | 'IN_TRANSIT' | 'SOLD' | 'CONSUMED' | 'LOST' | 'EMPTY';
  /** Came in by weight. */
  weightKg?: string | null;
  /** Weighed, and nobody knows its length yet: no metres, no value, and it cannot leave. */
  lengthPending?: boolean;
  isRemnant: boolean;
  remnantAt: string | null;
  ownerCustomer: Named | null;
  createdAt: string;
  lastMovementAt: string | null;
  unitCostEgp?: string;
}
export interface RollHistory {
  id: string;
  occurredAt: string;
  type: string;
  qty: string;
  warehouse: RefName;
  document: DocRef;
  user: UserRef;
  reversesMovementId: string | null;
}
export interface RollDetail extends RollRow {
  receiptDocument: { id: string; type: string; docNo: string | null } | null;
  history: RollHistory[];
}
export interface MoveRow {
  id: string;
  occurredAt: string;
  type: string;
  document: DocRef;
  item: ItemRef;
  warehouse: RefName;
  warehouseId: string;
  factoryId: string;
  qty: string;
  unit: RefName;
  party: ({ kind: string; id: string } & Named) | null;
  ownerCustomer: Named | null;
  rollCode: string | null;
  user: UserRef;
  unitCostEgp?: string;
}
export interface StockItemDetail {
  item: ItemRef;
  balances: {
    warehouseId: string;
    factoryId: string;
    warehouse: RefName;
    ownerCustomer: Named | null;
    qty: string;
    rollCount: number;
    value?: string;
    valueComplete?: boolean;
  }[];
  locations: { id: string; code: string; warehouse: RefName }[] | RefName[];
  minLevels: { warehouseId: string | null; minQty: string }[];
  openRolls: RollRow[];
  movements: MoveRow[];
}
export interface StockSummary {
  factoryValues: FactoryValue[];
  belowMinCount: number;
  openRolls: number;
  openRollsLength: string | number;
}

const useOn = () => useAuth().status === 'authenticated';

export const useStock = (params: Params) => {
  const enabled = useOn();
  return useQuery({
    queryKey: ['stk', 'stock', params],
    queryFn: () => api<StockPage>(`/stock${qs(params)}`),
    enabled,
    placeholderData: (p) => p,
  });
};
export const useStockItem = (id: string | undefined) =>
  useQuery({
    queryKey: ['stk', 'item', id],
    queryFn: () => api<StockItemDetail>(`/stock/items/${id}`),
    enabled: !!id,
  });
export const useRolls = (params: Params) => {
  const enabled = useOn();
  return useQuery({
    queryKey: ['stk', 'rolls', params],
    queryFn: () => api<Paged<RollRow>>(`/rolls${qs(params)}`),
    enabled,
    placeholderData: (p) => p,
  });
};
export const useRoll = (id: string | undefined) =>
  useQuery({
    queryKey: ['stk', 'roll', id],
    queryFn: () => api<RollDetail>(`/rolls/${id}`),
    enabled: !!id,
  });
export const useMoves = (params: Params, enabled = true) => {
  const on = useOn();
  return useQuery({
    queryKey: ['stk', 'moves', params],
    queryFn: () => api<Paged<MoveRow>>(`/moves${qs(params)}`),
    enabled: on && enabled,
    placeholderData: (p) => p,
  });
};
export const useStockSummary = (allowed = true) => {
  const enabled = useOn();
  return useQuery({
    queryKey: ['stk', 'summary'],
    queryFn: () => api<StockSummary>('/stock/summary'),
    enabled: enabled && allowed,
  });
};

export const ROLL_TONE: Record<RollRow['status'], Tone> = {
  AVAILABLE: 'ok',
  IN_TRANSIT: 'navy',
  SOLD: 'muted',
  CONSUMED: 'muted',
  LOST: 'warn',
  EMPTY: 'muted',
};
export const MOVE_TONE: Record<string, Tone> = {
  RECEIPT: 'ok',
  OPENING_BALANCE: 'ok',
  RETURN_IN: 'ok',
  TRANSFER_IN: 'ok',
  SALE: 'muted',
  RETURN_OUT: 'muted',
  TRANSFER_OUT: 'tape',
  ISSUE_TO_WIP: 'tape',
  COUNT_ADJUSTMENT: 'navy',
  RECLASSIFY_OUT: 'navy',
  RECLASSIFY_IN: 'navy',
  SCRAP: 'warn',
  REVERSAL: 'warn',
};
export const moveTypeLabel = (t: string) => (S.stk.moveType as Record<string, string>)[t] ?? t;
export const docTypeLabel = (t: string) => (S.stk.docType as Record<string, string>)[t] ?? t;
export const rollStatusLabel = (s: string) => (S.stk.rollStatus as Record<string, string>)[s] ?? s;

const CATEGORY_KIND = {
  FABRIC: 'fabric',
  LINING: 'lining',
  BUTTON: 'button',
  THREAD: 'thread',
  ZIPPER: 'zipper',
  PADDING: 'padding',
  PACKING: 'packing',
  FINISHED: 'finished',
} as const;
export const itemKind = (categoryCode: string) =>
  CATEGORY_KIND[categoryCode as keyof typeof CATEGORY_KIND] ?? 'fabric';

/** Fetches a binary endpoint with the access token (labels, Excel exports). */
export async function fetchBlob(path: string): Promise<Blob> {
  const res = await fetch(`${API_URL}${path}`, {
    credentials: 'include',
    headers: { Authorization: `Bearer ${getAccessToken() ?? ''}` },
  });
  if (!res.ok) {
    const b = (await res.json().catch(() => ({}))) as {
      code?: string;
      message?: string;
      messageAr?: string;
      messageEn?: string;
      details?: unknown;
    };
    throw new ApiError(
      res.status,
      b.code ?? 'UNKNOWN',
      b.message ?? '',
      b.details,
      b.messageAr,
      b.messageEn,
    );
  }
  return res.blob();
}
export function openBlob(blob: Blob, filename?: string) {
  const url = URL.createObjectURL(blob);
  if (filename) {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
  } else window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Name of an API item ref / stock row (base name in `nameAr/nameEn`, variant in `variantName*`) in the UI language. */
export function useRefName(): (
  i: Named & { variantNameAr?: string | null; variantNameEn?: string | null },
) => string {
  const itemName = useItemName();
  // The base name is in nameAr/nameEn, the variant in variantName*: split them so each is read once.
  return ({ nameAr, nameEn, ...variant }) => itemName({ ...variant, base: { nameAr, nameEn } });
}

/** multipart/form-data upload with the access token (the JSON helper cannot send files). */
export async function uploadFile<T>(
  path: string,
  file: File | null,
  fields: Record<string, string> = {},
): Promise<T> {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  if (file) form.append('file', file);
  const res = await fetch(`${API_URL}${path}`, {
    method: 'POST',
    body: form,
    credentials: 'include',
    headers: { Authorization: `Bearer ${getAccessToken() ?? ''}` },
  });
  const body = (await res.json().catch(() => ({}))) as {
    code?: string;
    message?: string;
    messageAr?: string;
    messageEn?: string;
    details?: unknown;
  };
  if (!res.ok)
    throw new ApiError(
      res.status,
      body.code ?? 'UNKNOWN',
      body.message ?? '',
      body.details,
      body.messageAr,
      body.messageEn,
    );
  return body as T;
}

/** Origin is free text without an English column: known countries are translated, anything else shows as typed. */
export const originText = (o: string | null | undefined): string =>
  o ? ((S.stk.origins as Record<string, string>)[o] ?? o) : '';
