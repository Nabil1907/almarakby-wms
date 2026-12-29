import type { OwnedItem } from './item-owner';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { S } from '../i18n';
import { useAuth } from './auth-store';

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export type Params = Record<string, string | number | boolean | undefined | null>;

export const qs = (params: Params = {}): string => {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params))
    if (v !== undefined && v !== null && v !== '') sp.set(k, String(v));
  const s = sp.toString();
  return s ? `?${s}` : '';
};

export interface Category {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  trackingMode: 'ROLL' | 'QUANTITY';
  isActive: boolean;
}
export interface Unit {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  isActive: boolean;
}
export interface Currency {
  code: string;
  nameAr: string;
  nameEn: string;
  defaultRate: string;
  isActive: boolean;
}

export interface ItemRow {
  id: string;
  code: string;
  baseId: string;
  variantNameAr: string;
  variantNameEn: string;
  colorHex: string | null;
  isActive: boolean;
  base: BaseRow;
  /** Finished goods (Sprint 5): the style-color parent, null on the parent itself. */
  parentItemId?: string | null;
  /** Finished goods (Sprint 5): the size SKU's size, e.g. "48". Null on the style-color parent. */
  size?: string | null;
  designNo?: string | null;
  designId?: string | null;
  customerId?: string | null;
  customer?: OwnedItem['customer'];
  fabricOrigin?: OwnedItem['fabricOrigin'];
  /** The codes on the supplier's swatch cards of this fabric. */
  cartelas?: { code: string }[];
}
export interface BaseRow {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  origin: string | null;
  spec: string | null;
  categoryId: string;
  stockUnitId: string;
  purchaseUnitId: string;
  purchaseFactor: string;
  /** Finished goods: the pieces followed in production. */
  productionParts: ('JACKET' | 'TROUSERS')[];
  isActive: boolean;
  category: Category;
  stockUnit: Unit;
  purchaseUnit: Unit;
  _count?: { items: number };
}
export interface BaseDetail extends BaseRow {
  items: Omit<ItemRow, 'base'>[];
  locked: boolean;
  nextVariantCode: string;
}

export interface TreeLocation {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  isActive: boolean;
  warehouseId: string;
}
export interface TreeWarehouse {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  kind: string;
  isActive: boolean;
  /** Holds goods that cannot be sold as they are. */
  isDamaged?: boolean;
  /** From this day it takes everyday documents; null: not started yet. */
  liveFrom?: string | null;
  factoryId: string;
  locations: TreeLocation[];
}
export interface TreeFactory {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  isActive: boolean;
  addressAr: string | null;
  phone: string | null;
  printHeaderAr: string | null;
  seriesPrefix: string;
  seriesNextNo: number;
  warehouses: TreeWarehouse[];
}

export interface Party {
  id: string;
  nameAr: string;
  nameEn: string | null;
  phone: string | null;
  notes: string | null;
  isActive: boolean;
  /** Customers: the number in its fabric codes; null when it owns no fabric. */
  fabricCode?: string | null;
  type?: string;
  country?: string | null;
  currencyCode?: string | null;
  jobType?: string | null;
}

export function useCustomers(q: string = '') {
  const enabled = useEnabled();
  return useQuery({
    queryKey: ['md', 'customers', q],
    queryFn: () => api<Paged<Party>>(`/customers${qs({ q, pageSize: 200 })}`),
    enabled,
  });
}

function useEnabled() {
  return useAuth().status === 'authenticated';
}

export function useTree(active: 'true' | 'all' = 'true') {
  const enabled = useEnabled();
  return useQuery({
    queryKey: ['md', 'tree', active],
    queryFn: () => api<{ factories: TreeFactory[] }>(`/structure/tree${qs({ active })}`),
    enabled,
  });
}
export function useCategories(active: 'true' | 'all' = 'true') {
  const enabled = useEnabled();
  return useQuery({
    queryKey: ['md', 'categories', active],
    queryFn: () => api<Category[]>(`/categories${qs({ active })}`),
    enabled,
  });
}
/** The factory's colours; the number is part of every fabric code. */
export interface ColorRow {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  hex: string | null;
  isActive: boolean;
}
export function useColors(active: 'true' | 'all' = 'true') {
  const enabled = useEnabled();
  return useQuery({
    queryKey: ['md', 'colors', active],
    queryFn: () => api<ColorRow[]>(`/colors${qs({ active })}`),
    enabled,
  });
}
export interface CodeSuggestion {
  /** FABRIC: built from the design, colour and owner. NEXT: the base's next number. */
  kind: 'FABRIC' | 'NEXT';
  code: string | null;
  next: string;
  missing: ('design' | 'color' | 'owner' | 'customerCode')[];
  /** Another item already has this code. */
  taken: boolean;
}
export function useUnits(active: 'true' | 'all' = 'true') {
  const enabled = useEnabled();
  return useQuery({
    queryKey: ['md', 'units', active],
    queryFn: () => api<Unit[]>(`/units${qs({ active })}`),
    enabled,
  });
}
export function useCurrencies(active: 'true' | 'all' = 'true') {
  const enabled = useEnabled();
  return useQuery({
    queryKey: ['md', 'currencies', active],
    queryFn: () => api<Currency[]>(`/currencies${qs({ active })}`),
    enabled,
  });
}
export function usePaged<T>(key: string, path: string, params: Params) {
  const enabled = useEnabled();
  return useQuery({
    queryKey: ['md', key, params],
    queryFn: () => api<Paged<T>>(`${path}${qs(params)}`),
    enabled,
    placeholderData: (prev) => prev,
  });
}
/** The whole list, however long it is: for a picker, where a missing row looks like it does not exist. */
export async function fetchAll<T>(path: string, params: Params = {}): Promise<Paged<T>> {
  const page = (n: number) => api<Paged<T>>(`${path}${qs({ ...params, page: n, pageSize: 1000 })}`);
  const all = await page(1);
  for (let n = 2; all.items.length < all.total; n++) {
    const { items } = await page(n);
    if (!items.length) break;
    all.items.push(...items);
  }
  return all;
}
/** Every base item, for a select. */
export function useAllBases() {
  const enabled = useEnabled();
  return useQuery({
    queryKey: ['md', 'bases', 'all'],
    queryFn: () => fetchAll<BaseRow>('/item-bases'),
    enabled,
  });
}
export function useUsed(entity: string, id: string | undefined) {
  return (
    useQuery({
      queryKey: ['md', 'usage', entity, id],
      queryFn: () => api<{ used: boolean }>(`/usage/${entity}/${id}`),
      enabled: !!id,
    }).data?.used ?? false
  );
}

/** Any master-data write invalidates every master-data query (they are all small). */
export const MD_KEY = ['md'] as const;

export const kindLabel = (k: string) => (S.md.kinds as Record<string, string>)[k] ?? k;
export const kindTone = (k: string) =>
  (
    ({
      FABRIC: 'navy',
      ACCESSORY: 'navy',
      WIP: 'tape',
      FINISHED: 'ok',
      SHOWROOM: 'ok',
      CUSTOMER_MATERIAL: 'muted',
    }) as Record<string, 'navy' | 'tape' | 'ok' | 'muted'>
  )[k] ?? 'muted';
export const customerTypeLabel = (t?: string) =>
  (S.md.customerTypes as Record<string, string>)[t ?? ''] ?? t ?? '';

/** Distinct origins for the filter (from the first page of bases; the list is short). */
export function useItemFilterOrigins(): string[] {
  const { data } = usePaged<{ origin: string | null }>('origins', '/item-bases', { pageSize: 200 });
  return [
    ...new Set((data?.items ?? []).map((b) => b.origin).filter((o): o is string => !!o)),
  ].sort();
}
