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
  unitCostEgp?: string | null;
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
  lines: PricingLine[];
}

export const usePricingReceipts = (params: Params) =>
  useQuery({
    queryKey: ['pricing', params],
    queryFn: () => api<Paged<PricingReceipt>>(`/pricing/receipts${qs(params)}`),
  });
export const priceReceipt = (
  id: string,
  lines: { itemId: string; unitPricePurchaseUnit: string }[],
) => api<PricingReceipt>(`/pricing/receipts/${id}`, { method: 'POST', json: { lines } });
