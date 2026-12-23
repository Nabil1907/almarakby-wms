import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from './api';
import { qs, type ItemRow, type Params } from './master-data';
import type { RefName } from './stock';

export interface TransferItemRow extends ItemRow {
  color?: { nameAr: string; nameEn: string } | null;
  customer?: RefName | null;
  design?: { serialNo: number } | null;
  size?: string | null;
}

export type TransferStatus =
  | 'DRAFT'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'SENT'
  | 'RECEIVED'
  | 'RECEIVED_WITH_DIFF'
  | 'REJECTED'
  | 'CANCELLED';

export interface TransferLineRoll {
  id: string;
  rollId: string | null;
  roll: { id: string; code: string; remainingLength: string } | null;
  sentLength: string | null;
  receivedLength: string | null;
}
export interface TransferLine {
  id: string;
  lineNo: number;
  itemId: string;
  item: TransferItemRow;
  qtySent: string | null;
  qtyReceived: string | null;
  diffDecision: 'FOUND_LATER' | 'LOST' | 'SENT_BACK' | null;
  diffResolvedAt: string | null;
  rolls: TransferLineRoll[];
}
export interface TransferApproval {
  id: string;
  decision: 'PENDING' | 'APPROVED' | 'REJECTED';
  reason: string | null;
}
export interface TransferRow {
  id: string;
  type: 'TRANSFER';
  docNo: string | null;
  status: TransferStatus;
  factoryId: string;
  factory: RefName;
  warehouseId: string;
  warehouse: RefName;
  toWarehouseId: string;
  toWarehouse: RefName & { factoryId: string; factory: RefName };
  seriesId: string | null;
  series: { id: string; no: number; factory: RefName & { seriesPrefix?: string } } | null;
  reason: string | null;
  notes: string | null;
  paperSerialNo: string | null;
  createdAt: string;
  createdById: string;
  createdBy: RefName;
  approvals: TransferApproval[];
}
export interface TransferDetail extends TransferRow {
  lines: TransferLine[];
}

/** What was sent on a roll: recorded at sending; a roll sent before that was recorded still has its full length. */
export const rollSent = (r: TransferLineRoll) =>
  Number(r.sentLength ?? r.roll?.remainingLength ?? 0);

/** What has not arrived yet on a line and was not settled: 0 once it all arrived, was lost or went back. */
export function lineOutstanding(l: TransferLine): number {
  if (l.diffDecision === 'LOST' || l.diffDecision === 'SENT_BACK') return 0;
  const left =
    l.rolls.length > 0
      ? l.rolls.reduce((s, r) => s + rollSent(r) - Number(r.receivedLength ?? 0), 0)
      : Number(l.qtySent ?? 0) - Number(l.qtyReceived ?? 0);
  return Math.max(0, Math.round(left * 1000) / 1000);
}

export interface CreateTransferLineInput {
  itemId: string;
  rollId?: string;
  qty?: string;
}
export interface CreateTransferInput {
  factoryId: string;
  warehouseId: string;
  toWarehouseId: string;
  seriesId?: string | null;
  driver?: string | null;
  vehicle?: string | null;
  reason?: string | null;
  notes?: string | null;
  lines: CreateTransferLineInput[];
}

export function useTransfers(params: Params) {
  return useQuery({
    queryKey: ['transfers', 'list', params],
    queryFn: () => api<TransferRow[]>(`/transfers${qs(params)}`),
  });
}
export function useTransfer(id: string | undefined) {
  return useQuery({
    queryKey: ['transfers', 'detail', id],
    queryFn: () => api<TransferDetail>(`/transfers/${id}`),
    enabled: !!id,
  });
}
export const createTransfer = (dto: CreateTransferInput) =>
  api<TransferDetail>('/transfers', { method: 'POST', json: dto });
export const decideTransfer = (
  id: string,
  dto: { decision: 'APPROVED' | 'REJECTED'; reason?: string },
) => api<TransferDetail>(`/transfers/${id}/decide`, { method: 'POST', json: dto });
export const sendTransfer = (id: string) =>
  api<TransferDetail>(`/transfers/${id}/send`, { method: 'POST' });
export interface ReceiveTransferInput {
  rolls?: { rollId: string; receivedLength?: string; locationId?: string | null }[];
  items?: { itemId: string; qty: string }[];
}
export const receiveTransfer = (id: string, dto: ReceiveTransferInput) =>
  api<TransferDetail>(`/transfers/${id}/receive`, { method: 'POST', json: dto });
export const resolveTransferDiff = (
  id: string,
  dto: {
    lineId?: string;
    rollRowId?: string;
    decision: 'FOUND_LATER' | 'LOST' | 'SENT_BACK';
    reason?: string;
  },
) => api<TransferDetail>(`/transfers/${id}/resolve`, { method: 'POST', json: dto });

export function useCreateTransfer() {
  return useMutation({ mutationFn: createTransfer });
}
