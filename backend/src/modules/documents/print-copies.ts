import type { PrintCopy } from './html-pdf-renderer';

// The second copy (for Mr. Mohamed Gamal) always carries NO label — never print
// "صورة - أ. محمد جمال" or "الكعب - أ. محمد جمال" on any document (print-templates/MUST-MATCH-PROMPT.md).
const FALLBACK: PrintCopy[] = [
  { labelAr: 'الأصل - المخزن', labelEn: 'Original - Warehouse' },
  { labelAr: '', labelEn: '' },
];

/** Parses the `print.copies.<TYPE>` setting (a JSON-encoded `{labelAr,labelEn}[]`). */
export function parseCopies(raw: unknown): PrintCopy[] {
  if (typeof raw !== 'string') return FALLBACK;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.every((c) => typeof c?.labelAr === 'string' && typeof c?.labelEn === 'string')) return parsed;
  } catch {
    // fall through to the default
  }
  return FALLBACK;
}
