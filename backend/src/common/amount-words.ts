// Verbatim port of docs/print-templates/helpers.js's amountWords — the approved print templates
// call this exact algorithm (as the Handlebars `amountWords` helper, see print-helpers.ts), so its
// output must match theirs exactly, not the richer grammar a from-scratch version might produce.

const ONES = ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة'];
const TEENS = ['عشرة', 'أحد عشر', 'اثنا عشر', 'ثلاثة عشر', 'أربعة عشر', 'خمسة عشر', 'ستة عشر', 'سبعة عشر', 'ثمانية عشر', 'تسعة عشر'];
const TENS = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
const HUNDREDS = ['', 'مائة', 'مائتان', 'ثلاثمائة', 'أربعمائة', 'خمسمائة', 'ستمائة', 'سبعمائة', 'ثمانمائة', 'تسعمائة'];

function below1000(n: number): string {
  const parts: string[] = [];
  const h = Math.floor(n / 100);
  const r = n % 100;
  if (h) parts.push(HUNDREDS[h]);
  if (r) {
    if (r < 10) parts.push(ONES[r]);
    else if (r < 20) parts.push(TEENS[r - 10]);
    else parts.push(r % 10 ? `${ONES[r % 10]} و${TENS[Math.floor(r / 10)]}` : TENS[Math.floor(r / 10)]);
  }
  return parts.join(' و');
}

function scale(n: number, one: string, two: string, plural: string): string {
  if (n === 1) return one;
  if (n === 2) return two;
  if (n >= 3 && n <= 10) return `${below1000(n)} ${plural}`;
  return `${below1000(n)} ${one}`;
}

/** 12500 -> "اثنا عشر ألف وخمسمائة" */
function intWords(n: number): string {
  if (n === 0) return 'صفر';
  const parts: string[] = [];
  const millions = Math.floor(n / 1e6);
  const thousands = Math.floor((n % 1e6) / 1000);
  const rest = n % 1000;
  if (millions) parts.push(scale(millions, 'مليون', 'مليونان', 'ملايين'));
  if (thousands) parts.push(scale(thousands, 'ألف', 'ألفان', 'آلاف'));
  if (rest) parts.push(below1000(rest));
  return parts.join(' و');
}

/** 12500.50 -> "اثنا عشر ألف وخمسمائة جنيه مصري وخمسون قرش لا غير" — the invoice/delivery-note
 *  trust clause (the template itself writes the leading "فقط وقدره: "). */
export function amountWords(amount: number | string): string {
  const total = Math.round(Number(amount || 0) * 100);
  const pounds = Math.floor(total / 100);
  const piasters = total % 100;
  let s = `${intWords(pounds)} جنيه مصري`;
  if (piasters) s += ` و${intWords(piasters)} قرش`;
  return `${s} لا غير`;
}
