import { PriceField } from '../../common/decorators';

export const make = <T extends object>(
  Cls: new () => T,
  data: Partial<T> & Record<string, unknown>,
): T => Object.assign(new Cls(), data);

// @response-dto
export class InvoiceLineResponseDto {
  id?: string;
  itemId?: string;
  nameAr?: string;
  nameEn?: string;
  /** Finished goods; null for fabric, which has `qty` in `unit`. */
  pieces?: number | null;
  qty?: string | null;
  unit?: { code: string; nameAr: string; nameEn: string } | null;
  @PriceField() unitPrice?: string;
  @PriceField() lineTotal?: string;
}

// @response-dto
export class InvoiceResponseDto {
  id?: string;
  docNo?: string;
  year?: number;
  number?: number;
  status?: string;
  date?: Date;
  customerId?: string;
  customer?: { nameAr: string; nameEn: string | null };
  issueDocNo?: string | null;
  /** Null for sold fabric. */
  orderDocNo?: string | null;
  salesOrderId?: string | null;
  issueDocumentId?: string;
  cancelReason?: string | null;
  lines?: InvoiceLineResponseDto[];
  @PriceField() totalEgp?: string;
}

// @response-dto
export class InvoiceDraftLineDto {
  itemId?: string;
  factoryId?: string;
  nameAr?: string;
  nameEn?: string;
  code?: string;
  quantity?: string;
  /** Null for finished goods, which are pieces. */
  unit?: { code: string; nameAr: string; nameEn: string } | null;
  @PriceField() suggestedPrice?: string | null;
}

// @response-dto
export class InvoiceDraftDto {
  issueDocumentId?: string;
  issueDocNo?: string | null;
  factoryId?: string;
  customerId?: string;
  customer?: { nameAr: string; nameEn: string | null } | null;
  lines?: InvoiceDraftLineDto[];
}
