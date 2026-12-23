import type { PricedPrintLine } from '../documents/document-pdf.service';
import type { InvoiceDetail } from './invoice.repository';

/** An invoice line on the invoice and the delivery note. Fabric has its unit; finished goods are pieces. */
export const printLine = (l: InvoiceDetail['lines'][number]): PricedPrintLine => ({
  code: l.item.code,
  itemName: `${l.item.base.nameAr} ${l.item.variantNameAr}`,
  colorName: l.item.color?.nameAr,
  pieces: l.pieces ?? Number(l.qty),
  unitPrice: Number(l.unitPrice),
  lineTotal: Number(l.lineTotal),
  ...(l.qty ? { unit: l.item.base.stockUnit } : {}),
});
