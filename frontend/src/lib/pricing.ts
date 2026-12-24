import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { qs, type Paged, type Params } from './master-data';
import type { Named } from './name';
import type { ItemRef } from './stock';

export interface PricingLine {
  item: ItemRef;
  qty: string;
  qtyPurchaseUnit: string;
  stockUnit: Named;
  purchaseUnit: Named;
  purchaseFactor: string;
  unitPricePurchaseUnit?: string | null;
  /** The share of shipping and customs in one stock unit. */
  landedPerUnitEgp?: string | null;
  unitCostEgp?: string | null;
}
export type SpreadMethod = 'BY_VALUE' | 'BY_QTY';
export interface Landed {
  shippingEgp: string;
  customsEgp: string;
  method: SpreadMethod;
}
export interface DayRate extends Named {
  code: string;
  exchangeRate: string;
}
export interface PricingBody {
  currencyCode: string;
  exchangeRate?: string;
  landed?: Landed;
  lines: { itemId: string; unitPricePurchaseUnit: string }[];
}
export interface PricingReceipt {
  id: string;
  docNo: string | null;
  factoryId: string;
  factory: Named;
  warehouse: Named | null;
  supplier: Named | null;
  supplierInvoiceNo: string | null;
  createdAt: string;
  pricedAt: string | null;
  currencyCode: string;
  exchangeRate?: string | null;
  landed: Partial<Landed> | null;
  lines: PricingLine[];
}

export const usePricingReceipts = (params: Params) =>
  useQuery({
    queryKey: ['pricing', params],
    queryFn: () => api<Paged<PricingReceipt>>(`/pricing/receipts${qs(params)}`),
  });
/** The active currencies, each at its rate on the day the goods came. */
export const useDayRates = (id: string) =>
  useQuery({
    queryKey: ['pricing', id, 'rates'],
    queryFn: () => api<DayRate[]>(`/pricing/receipts/${id}/rates`),
  });
export const priceReceipt = (id: string, body: PricingBody) =>
  api<PricingReceipt>(`/pricing/receipts/${id}`, { method: 'POST', json: body });

/** The same sum as the server's receiptCosts, shown while typing; what is saved is the server's. */
export function previewCosts(
  lines: { price: number; factor: number; qty: number }[],
  rate: number,
  landed: { total: number; method: SpreadMethod },
): number[] {
  const goods = lines.map((l) => (l.price * rate) / l.factor);
  const weight = lines.map((l, i) => (landed.method === 'BY_QTY' ? l.qty : goods[i] * l.qty));
  const all = weight.reduce((a, b) => a + b, 0);
  return lines.map((l, i) => {
    const share = all > 0 && l.qty > 0 ? (landed.total * weight[i]) / all / l.qty : 0;
    return Math.round((goods[i] + share) * 100) / 100;
  });
}
