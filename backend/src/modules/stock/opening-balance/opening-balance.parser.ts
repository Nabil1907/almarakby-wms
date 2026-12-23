import ExcelJS from 'exceljs';
import { badRequest } from '../../../common/errors';
import { normalizeSearch } from '../../../common/arabic-search';

export interface ObColumn {
  key: string;
  ar: string;
  en: string;
  required: boolean;
}

export const ROLL_SHEET = 'Rolls';
export const QTY_SHEET = 'Quantities';

export const ROLL_COLUMNS: ObColumn[] = [
  { key: 'item', ar: 'كود الصنف', en: 'Item code', required: true },
  { key: 'lot', ar: 'اللوط', en: 'Lot', required: false },
  { key: 'length', ar: 'الطول', en: 'Length', required: false },
  { key: 'location', ar: 'كود المكان', en: 'Location code', required: false },
  { key: 'weight', ar: 'الوزن (كجم)', en: 'Weight (kg)', required: false },
  { key: 'owner', ar: 'الملكية', en: 'Owner', required: false },
];
export const QTY_COLUMNS: ObColumn[] = [
  { key: 'item', ar: 'كود الصنف', en: 'Item code', required: true },
  { key: 'qty', ar: 'الكمية', en: 'Quantity', required: true },
  { key: 'location', ar: 'كود المكان', en: 'Location code', required: false },
  { key: 'cost', ar: 'التكلفة (جنيه)', en: 'Unit cost (EGP)', required: false },
];

export const headerText = (c: ObColumn) => `${c.ar} / ${c.en}`;

export interface ObRow {
  sheet: typeof ROLL_SHEET | typeof QTY_SHEET;
  row: number;
  cells: Record<string, string>;
}

const norm = (s: string) => normalizeSearch(s).replace(/\s+/g, ' ');

/** A header matches by its Arabic text, its English text, or both ("كود الصنف / Item code"). */
function matchKey(text: string, columns: ObColumn[]): string | null {
  const t = norm(text);
  for (const c of columns) {
    if ([c.ar, c.en, headerText(c)].some((h) => norm(h) === t)) return c.key;
  }
  return null;
}

function readSheet(ws: ExcelJS.Worksheet, sheet: ObRow['sheet'], columns: ObColumn[]): ObRow[] {
  const col = new Map<string, number>();
  ws.getRow(1).eachCell((cell, n) => {
    const key = matchKey(cell.text, columns);
    if (key && !col.has(key)) col.set(key, n);
  });
  const missing = columns.filter((c) => c.required && !col.has(c.key));
  if (missing.length)
    throw badRequest(
      'MISSING_COLUMNS',
      `أعمدة ناقصة في ورقة ${sheet}: ${missing.map((c) => c.ar).join('، ')}. حمّل القالب من جديد`,
      { sheet, missing: missing.map((c) => headerText(c)) },
      `Missing columns in sheet ${sheet}: ${missing.map((c) => c.en).join(', ')}. Download the template again`,
    );
  const rows: ObRow[] = [];
  for (let r = 2; r <= ws.rowCount; r++) {
    const cells: Record<string, string> = {};
    let any = false;
    for (const c of columns) {
      const n = col.get(c.key);
      const text = n ? ws.getCell(r, n).text.trim() : '';
      cells[c.key] = text;
      if (text) any = true;
    }
    if (any) rows.push({ sheet, row: r, cells });
  }
  return rows;
}

export const MAX_OB_ROWS = 5000;

/** Both sheets are optional (a warehouse may hold only rolls or only quantities), but the file must have rows. */
export async function parseOpeningBalanceFile(buffer: Buffer): Promise<ObRow[]> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  } catch {
    throw badRequest('BAD_FILE', 'الملف ليس ملف إكسل (xlsx) صالحًا', undefined, 'The file is not a valid Excel (xlsx) file');
  }
  const rolls = wb.getWorksheet(ROLL_SHEET);
  const qty = wb.getWorksheet(QTY_SHEET);
  if (!rolls && !qty)
    throw badRequest('BAD_FILE', `لا توجد ورقة ${ROLL_SHEET} أو ${QTY_SHEET} في الملف. حمّل القالب من جديد`, undefined, `The file has no ${ROLL_SHEET} or ${QTY_SHEET} sheet. Download the template again`);
  const rows = [...(rolls ? readSheet(rolls, ROLL_SHEET, ROLL_COLUMNS) : []), ...(qty ? readSheet(qty, QTY_SHEET, QTY_COLUMNS) : [])];
  if (rows.length === 0) throw badRequest('EMPTY_FILE', 'الملف لا يحتوي على بيانات', undefined, 'The file has no data');
  if (rows.length > MAX_OB_ROWS) throw badRequest('TOO_MANY_ROWS', `الحد الأقصى ${MAX_OB_ROWS} صف في الملف الواحد`, undefined, `The maximum is ${MAX_OB_ROWS} rows per file`);
  return rows;
}

const AR_DIGITS = /[٠-٩]/g;
/** A plain decimal (Latin or Arabic-Indic digits, `.` or `,` as the separator); null when it is not a number. */
export function parseDecimal(text: string, maxDp: number): string | null {
  const t = text.replace(AR_DIGITS, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/\s/g, '').replace(',', '.');
  if (!new RegExp(`^\\d{1,11}(\\.\\d{1,${maxDp}})?$`).test(t)) return null;
  return t;
}
