import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { qs, type ItemRow, type Paged, type Params } from './master-data';
import type { RefName } from './stock';

export type ReceiptStatus =
  'DRAFT' | 'PENDING_CONFIRM' | 'RETURNED' | 'POSTED' | 'SHORTAGE_PENDING' | 'CLOSED' | 'REVERSED';

export interface ReceiptRollLine {
  id: string;
  lot: string | null;
  supplierLength: string | null;
  actualLength: string | null;
  weightKg?: string | null;
  rollId: string | null;
  location: RefName | null;
}
export interface ReceiptLine {
  id: string;
  lineNo: number;
  itemId: string;
  item: ItemRow;
  location: RefName | null;
  notes: string | null;
  qtyInvoicedPurchaseUnit: string | null;
  qtyActualPurchaseUnit: string | null;
  rolls: ReceiptRollLine[];
}
export interface ShortageDecisionInfo {
  decision: 'ACCEPT' | 'CLAIM_SUPPLIER';
  claimNote: string | null;
  decidedAt: string;
  decidedBy: RefName;
}
export interface ReceiptRow {
  id: string;
  type: 'RECEIPT';
  docNo: string | null;
  status: ReceiptStatus;
  factoryId: string;
  factory: RefName;
  warehouseId: string;
  warehouse: RefName;
  supplierId: string | null;
  supplier: RefName | null;
  customerId: string | null;
  customerFabricOrderId?: string | null;
  customer: RefName | null;
  supplierInvoiceNo: string | null;
  containerNo: string | null;
  /** The number printed in the factory's paper book; a setting makes it required. */
  paperSerialNo: string | null;
  notes: string | null;
  createdAt: string;
  createdById: string;
  createdBy: RefName;
  confirmedAt: string | null;
  confirmedBy: RefName | null;
  returnedAt: string | null;
  returnedReason: string | null;
  returnedBy: RefName | null;
  shortageDecision: ShortageDecisionInfo | null;
}
export interface ReceiptDetail extends ReceiptRow {
  lines: ReceiptLine[];
}

export interface ReceiptLineInput {
  itemId: string;
  locationId?: string | null;
  notes?: string | null;
  /** Each with a measured length or a weight. */
  rolls?: {
    lot?: string | null;
    supplierLength?: string | null;
    actualLength?: string;
    weightKg?: string;
  }[];
  qtyInvoicedPurchaseUnit?: string;
  qtyActualPurchaseUnit?: string;
}
export interface ReceiptFormInput {
  factoryId: string;
  warehouseId: string;
  supplierId?: string | null;
  customerId?: string | null;
  /** Customer material: the fabric order it arrives for. */
  customerFabricOrderId?: string | null;
  supplierInvoiceNo?: string | null;
  containerNo?: string | null;
  paperSerialNo?: string | null;
  notes?: string | null;
  lines?: ReceiptLineInput[];
}

/** Items for the receipt picker: ROLL items for FABRIC/LINING/CUSTOMER_MATERIAL warehouses, QUANTITY for ACCESSORY. */
export function useReceiptPickerItems(warehouseKind: string | undefined) {
  const trackingMode =
    warehouseKind === 'ACCESSORY' ? 'QUANTITY' : warehouseKind ? 'ROLL' : undefined;
  return useQuery({
    queryKey: ['receipts', 'picker-items', trackingMode],
    queryFn: () => api<Paged<ItemRow>>(`/items${qs({ trackingMode, pageSize: 500 })}`),
    enabled: !!warehouseKind,
  });
}

export function useReceipts(params: Params) {
  return useQuery({
    queryKey: ['receipts', 'list', params],
    queryFn: () => api<Paged<ReceiptRow>>(`/receipts${qs(params)}`),
  });
}

export function useReceipt(id: string | undefined) {
  return useQuery({
    queryKey: ['receipts', 'detail', id],
    queryFn: () => api<ReceiptDetail>(`/receipts/${id}`),
    enabled: !!id,
  });
}

export const createReceipt = (dto: ReceiptFormInput) =>
  api<ReceiptDetail>('/receipts', { method: 'POST', json: dto });
export const updateReceipt = (id: string, dto: ReceiptFormInput) =>
  api<ReceiptDetail>(`/receipts/${id}`, { method: 'PATCH', json: dto });
export const submitReceipt = (
  id: string,
  dto: {
    duplicateInvoiceOverride?: boolean;
    duplicateInvoiceReason?: string;
    lengthWarningAcknowledged?: boolean;
  } = {},
) => api<ReceiptDetail>(`/receipts/${id}/submit`, { method: 'POST', json: dto });
export const confirmReceipt = (id: string) =>
  api<ReceiptDetail>(`/receipts/${id}/confirm`, { method: 'POST' });
export const returnReceipt = (id: string, reason: string) =>
  api<ReceiptDetail>(`/receipts/${id}/return`, { method: 'POST', json: { reason } });
export const decideShortage = (
  id: string,
  dto: { decision: 'ACCEPT' | 'CLAIM_SUPPLIER'; claimNote?: string },
) => api<ReceiptDetail>(`/receipts/${id}/shortage-decision`, { method: 'POST', json: dto });
export const reverseReceipt = (id: string, reason: string) =>
  api<ReceiptDetail>(`/receipts/${id}/reverse`, { method: 'POST', json: { reason } });

export interface MyTask {
  type: string;
  documentId: string;
  docNo: string;
  titleAr: string;
  titleEn: string;
  factoryId: string;
  since: string;
  value?: string;
}
export function useMyTasks() {
  return useQuery({ queryKey: ['me', 'tasks'], queryFn: () => api<MyTask[]>('/me/tasks') });
}

export interface MyNotification {
  id: string;
  type: string;
  payload: { documentId: string | null; titleAr: string; titleEn: string };
  readAt: string | null;
  /** When its task was finished, by anyone. Null while it waits, and on plain news. */
  doneAt: string | null;
  createdAt: string;
}
export function useMyNotifications() {
  return useQuery({
    queryKey: ['me', 'notifications'],
    queryFn: () => api<MyNotification[]>('/me/notifications'),
    // Often enough to feel live, also while the tab is behind another one.
    refetchInterval: 10_000,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: 'always',
  });
}
export const markAllNotificationsRead = () => api('/me/notifications/read-all', { method: 'POST' });
export const markNotificationRead = (id: string) =>
  api(`/me/notifications/${id}/read`, { method: 'POST' });

/** The document types that wait for an approval under the current rules. */
export function useApprovalRules() {
  return useQuery({
    queryKey: ['approvals', 'rules'],
    queryFn: () => api<{ docTypes: string[] }>('/approvals/rules'),
  });
}
