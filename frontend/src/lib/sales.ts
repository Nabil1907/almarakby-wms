import { useQuery } from '@tanstack/react-query';
import { api, API_URL, getAccessToken } from './api';
import { qs, type ItemRow, type Paged, type Params } from './master-data';
import type { Named } from './name';
import type { RefName } from './stock';

// ───────────────────────────── orders ─────────────────────────────

export type OrderUnit = 'SETS' | 'PIECES';
export type OrderStatus = 'OPEN' | 'PARTIAL' | 'FULFILLED' | 'CLOSED' | 'CANCELLED';

export interface OrderLineRow {
  id: string;
  lineNo: number;
  itemId: string;
  item: ItemRow;
  unit: OrderUnit;
  qtySets: number | null;
  qtyPiecesBySize: Record<string, number> | null;
  note: string | null;
  setsIssued: number;
  piecesIssued: number;
}
export interface OrderRow {
  id: string;
  docNo: string;
  year: number;
  number: number;
  customerId: string;
  customer: RefName;
  date: string;
  notes: string | null;
  status: OrderStatus;
  createdAt: string;
  createdBy: RefName;
}
export interface OrderDetail extends OrderRow {
  lines: OrderLineRow[];
  issues: {
    id: string;
    docNo: string | null;
    factoryId: string;
    status: string;
    createdAt: string;
  }[];
  invoices: { id: string; status: string }[];
}

export interface OrderLineInput {
  itemId: string;
  unit: OrderUnit;
  qtySets?: number;
  qtyPiecesBySize?: Record<string, number>;
  note?: string;
}
export interface OrderFormInput {
  customerId: string;
  notes?: string;
  lines: OrderLineInput[];
}

export function useOrders(params: Params) {
  return useQuery({
    queryKey: ['orders', 'list', params],
    queryFn: () => api<Paged<OrderRow>>(`/orders${qs(params)}`),
  });
}
export function useOrder(id: string | undefined) {
  return useQuery({
    queryKey: ['orders', 'detail', id],
    queryFn: () => api<OrderDetail>(`/orders/${id}`),
    enabled: !!id,
  });
}
export const createOrder = (dto: OrderFormInput) =>
  api<OrderDetail>('/orders', { method: 'POST', json: dto });
export const updateOrder = (id: string, dto: OrderFormInput) =>
  api<OrderDetail>(`/orders/${id}`, { method: 'PATCH', json: dto });
export const closeOrder = (id: string, reason: string) =>
  api<OrderDetail>(`/orders/${id}/close`, { method: 'POST', json: { reason } });
export const cancelOrder = (id: string) =>
  api<OrderDetail>(`/orders/${id}/cancel`, { method: 'POST' });

// ───────────────────────────── invoices ─────────────────────────────

export interface InvoiceLineRow {
  id: string;
  itemId: string;
  nameAr: string;
  nameEn: string;
  /** Finished goods are billed by the piece, fabric by its own quantity and unit. */
  pieces: number | null;
  qty: string | null;
  unit: RefName | null;
  unitPrice?: string;
  lineTotal?: string;
}
export interface InvoiceRow {
  id: string;
  docNo: string;
  year: number;
  number: number;
  status: 'POSTED' | 'CANCELLED';
  date: string;
  customerId: string;
  customer: Named;
  /** Null for fabric, which is sold without an order. */
  salesOrderId: string | null;
  orderDocNo: string | null;
  issueDocumentId: string;
  issueDocNo: string | null;
  cancelReason: string | null;
  lines: InvoiceLineRow[];
  totalEgp?: string;
}

export function useInvoices(params: Params) {
  return useQuery({
    queryKey: ['invoices', 'list', params],
    queryFn: () => api<Paged<InvoiceRow>>(`/invoices${qs(params)}`),
  });
}
export function useInvoice(id: string | undefined) {
  return useQuery({
    queryKey: ['invoices', 'detail', id],
    queryFn: () => api<InvoiceRow>(`/invoices/${id}`),
    enabled: !!id,
  });
}
/** Posted sales, of finished goods or fabric, that nobody billed yet. */
export interface WaitingIssue {
  id: string;
  docNo: string | null;
  type: 'FINISHED_ISSUE' | 'FABRIC_ISSUE';
  factoryId: string;
  factory: RefName;
  customer: Named | null;
  createdAt: string;
}
export function useIssuesToInvoice(enabled: boolean) {
  return useQuery({
    queryKey: ['invoices', 'waiting'],
    queryFn: () => api<WaitingIssue[]>('/invoices/waiting'),
    enabled,
  });
}
/** What an issue would be billed for, with a price to start from: this customer's last, else the list's. */
export interface InvoiceDraft {
  issueDocumentId: string;
  issueDocNo: string | null;
  customerId: string;
  customer: Named;
  lines: {
    itemId: string;
    nameAr: string;
    nameEn: string;
    code: string;
    quantity: string | number;
    /** Null: pieces. */
    unit: RefName | null;
    suggestedPrice: string | null;
  }[];
}
export function useInvoiceDraft(issueId: string) {
  return useQuery({
    queryKey: ['invoices', 'draft', issueId],
    queryFn: () => api<InvoiceDraft>(`/invoices/draft/${issueId}`),
  });
}
export const createInvoice = (dto: {
  issueDocumentId: string;
  lines: { itemId: string; unitPrice: string }[];
}) => api<InvoiceRow>('/invoices', { method: 'POST', json: dto });
export const cancelInvoice = (id: string, reason: string) =>
  api<InvoiceRow>(`/invoices/${id}/cancel`, { method: 'POST', json: { reason } });

export const markDeliveryNoteSigned = (invoiceId: string) =>
  api(`/invoices/${invoiceId}/delivery-note/sign`, { method: 'POST' });

export async function uploadDeliveryNotePhoto(invoiceId: string, file: File) {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch(`${API_URL}/invoices/${invoiceId}/delivery-note/photo`, {
    method: 'POST',
    credentials: 'include',
    headers: { Authorization: `Bearer ${getAccessToken() ?? ''}` },
    body: form,
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

// ───────────────────────────── price list ─────────────────────────────

export type CustomerType = 'WHOLESALE' | 'RETAIL' | 'CORPORATE' | 'BRANCH';
export interface PriceListRow {
  id: string;
  itemId: string;
  item: ItemRow;
  customerType: CustomerType;
  unitPrice: string;
  effectiveFrom: string;
  createdAt: string;
}
export function usePriceList(params: Params) {
  return useQuery({
    queryKey: ['prices', 'list', params],
    queryFn: () => api<Paged<PriceListRow>>(`/admin/prices${qs(params)}`),
  });
}
export const setPrice = (dto: {
  itemId: string;
  customerType: CustomerType;
  unitPrice: string;
  effectiveFrom?: string;
}) => api<PriceListRow>('/admin/prices', { method: 'POST', json: dto });
