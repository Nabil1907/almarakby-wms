import type * as Handlebars from 'handlebars';
import { amountWords } from '../../common/amount-words';

/** Verbatim TypeScript port of docs/print-templates/helpers.js — same names, same output, so the
 *  rendered PDFs match the approved templates exactly. Don't "improve" these; if a template needs
 *  different behaviour, change the .hbs file and say why, not this file. The one addition is in
 *  invoiceTotal: a line that brings its recorded `lineTotal` counts with that, not with pieces × price. */
export const fmtNum = (n: unknown, d = 2) =>
  Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: d });
const asArray = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v : []);
const asBySize = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
const sumBy = (arr: unknown, key: string): number =>
  asArray(arr).reduce((a: number, x) => a + Number(x[key] || 0), 0);
const rowTotal = (bySize: unknown): number =>
  Object.values(asBySize(bySize)).reduce<number>((a, v) => a + Number(v || 0), 0);

export function registerPrintHelpers(hb: typeof Handlebars): void {
  hb.registerHelper({
    inc: (i: number) => i + 1,
    fmt: (n: unknown) => fmtNum(n),
    money: (n: unknown) =>
      Number(n || 0).toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }),
    mul: (a: unknown, b: unknown) => Number(a || 0) * Number(b || 0),
    sum: (arr: unknown, key: string) => sumBy(arr, key),
    sumLen: (arr: unknown, key: string): number =>
      asArray(arr).reduce(
        (a: number, x) => a + ((x[key] as unknown[] | undefined) ?? []).length,
        0,
      ),
    join: (arr: unknown, sep: string) =>
      asArray(arr)
        .map((x) => fmtNum(x))
        .join(sep),
    rowTotal: (bySize: unknown) => rowTotal(bySize),
    gridTotal: (lines: unknown): number =>
      asArray(lines).reduce((a: number, l) => a + rowTotal(l.bySize), 0),
    colTotal: (lines: unknown, size: string): number | string =>
      asArray(lines).reduce((a: number, l) => a + Number(asBySize(l.bySize)[size] || 0), 0) || '–',
    sizeCell: (bySize: unknown, size: string) => {
      const v = Number(asBySize(bySize)[size] || 0);
      return new hb.SafeString(v ? `<td class="sz num">${v}</td>` : `<td class="sz zero">–</td>`);
    },
    invoiceTotal: (lines: unknown, discount: unknown): number =>
      asArray(lines).reduce(
        (a: number, l) =>
          a +
          (l.lineTotal === undefined
            ? Number(l.pieces || 0) * Number(l.unitPrice || 0)
            : Number(l.lineTotal)),
        0,
      ) - Number(discount || 0),
    amountWords: (n: unknown) => amountWords(n as number),
    // Pads short documents with empty ruled rows, like the paper books.
    blank: (lines: unknown, min: number) =>
      Array.from({ length: Math.max(0, min - asArray(lines).length) }),
    times(this: unknown, n: number, opts: Handlebars.HelperOptions) {
      return Array.from({ length: n })
        .map(() => opts.fn(this))
        .join('');
    },
  });
}
