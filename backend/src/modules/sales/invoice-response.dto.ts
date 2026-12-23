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
  pieces?: number;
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
  orderDocNo?: string;
  salesOrderId?: string;
  issueDocumentId?: string;
  cancelReason?: string | null;
  lines?: InvoiceLineResponseDto[];
  @PriceField() totalEgp?: string;
}
