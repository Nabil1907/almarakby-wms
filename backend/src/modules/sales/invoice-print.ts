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

interface IssuedSize {
  qtyActual: { toString(): string } | null;
  item: { parentItemId: string | null; size: string | null };
}

/** The sizes handed over of one model, "مقاسات 48 (4)، 50 (6)": the customer signs for them on the delivery note. */
export function sizesText(itemId: string, issued: IssuedSize[]): string | null {
  const bySize = new Map<string, number>();
  for (const l of issued)
    if (l.item.parentItemId === itemId && l.item.size && Number(l.qtyActual) > 0)
      bySize.set(l.item.size, (bySize.get(l.item.size) ?? 0) + Number(l.qtyActual));
  if (bySize.size === 0) return null;
  const sizes = [...bySize].sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }));
  return `مقاسات ${sizes.map(([size, qty]) => `${size} (${qty})`).join('، ')}`;
}
