import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from './api';
import { qs } from './master-data';
import type { Named } from './name';

export type AccountSide = 'suppliers' | 'customers';
export interface Balance {
  currencyCode: string;
  charged: string;
  paid: string;
  balance: string;
}
export interface AccountRow extends Named {
  id: string;
  balances: Balance[];
  /** Receipts or returns whose price is not known yet, so the balance leaves them out. */
  unpriced: number;
  lastAt: string | null;
}
export type EntryKind =
  'RECEIPT' | 'SUPPLIER_RETURN' | 'INVOICE' | 'CUSTOMER_RETURN' | 'PAYMENT' | 'REFUND';
export type PayMethod = 'CASH' | 'BANK' | 'CHEQUE';
export interface StatementLine {
  id: string;
  kind: EntryKind;
  at: string;
  docNo: string | null;
  factory: Named;
  reference: string | null;
  note: string | null;
  method: PayMethod | null;
  currencyCode: string;
  exchangeRate: string;
  amount: string | null;
  balance: string;
}
export interface Statement {
  party: Named & { id: string };
  balances: Balance[];
  lines: StatementLine[];
  cancelled: {
    id: string;
    kind: 'PAYMENT' | 'REFUND';
    paidOn: string;
    currencyCode: string;
    amount: string;
    reason: string;
    cancelledBy: Named | null;
  }[];
}
export interface PaymentBody {
  id: string;
  factoryId: string;
  kind: 'PAYMENT' | 'REFUND';
  method: PayMethod;
  currencyCode: string;
  amount: string;
  exchangeRate?: string;
  paidOn: string;
  reference?: string;
  note?: string;
}

export const useAccounts = (side: AccountSide, q: string) =>
  useQuery({
    queryKey: ['accounts', side, 'list', q],
    queryFn: () => api<{ items: AccountRow[] }>(`/accounts/${side}${qs({ q })}`),
    placeholderData: keepPreviousData,
  });
/** Customer accounts stay hidden until they are switched on in the settings. */
export const useAccountFeatures = (enabled = true) =>
  useQuery({
    queryKey: ['accounts', 'features'],
    queryFn: () => api<{ customers: boolean }>('/accounts/features'),
    enabled,
  });
export const useStatement = (side: AccountSide, id: string | null) =>
  useQuery({
    queryKey: ['accounts', side, id],
    queryFn: () => api<Statement>(`/accounts/${side}/${id}`),
    enabled: !!id,
  });
export const recordPayment = (side: AccountSide, partyId: string, json: PaymentBody) =>
  api(`/accounts/${side}/${partyId}/payments`, { method: 'POST', json });
export const cancelPayment = (side: AccountSide, id: string, reason: string) =>
  api(`/accounts/${side}/payments/${id}/cancel`, { method: 'POST', json: { reason } });
