// Handlebars helpers used by the ELMARAKBY print templates.
// The backend's DocumentPdfService should register the same helpers (port as-is).

const ONES = ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة'];
const TEENS = ['عشرة', 'أحد عشر', 'اثنا عشر', 'ثلاثة عشر', 'أربعة عشر', 'خمسة عشر', 'ستة عشر', 'سبعة عشر', 'ثمانية عشر', 'تسعة عشر'];
const TENS = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
const HUNDREDS = ['', 'مائة', 'مائتان', 'ثلاثمائة', 'أربعمائة', 'خمسمائة', 'ستمائة', 'سبعمائة', 'ثمانمائة', 'تسعمائة'];

function below1000(n) {
  const parts = [];
  const h = Math.floor(n / 100), r = n % 100;
  if (h) parts.push(HUNDREDS[h]);
  if (r) {
    if (r < 10) parts.push(ONES[r]);
    else if (r < 20) parts.push(TEENS[r - 10]);
    else parts.push(r % 10 ? `${ONES[r % 10]} و${TENS[Math.floor(r / 10)]}` : TENS[Math.floor(r / 10)]);
  }
  return parts.join(' و');
}

function scale(n, one, two, plural) {
  if (n === 1) return one;
  if (n === 2) return two;
  if (n >= 3 && n <= 10) return `${below1000(n)} ${plural}`;
  return `${below1000(n)} ${one}`;
}

// 12500 -> "اثنا عشر ألف وخمسمائة"
function intWords(n) {
  if (n === 0) return 'صفر';
  const parts = [];
  const millions = Math.floor(n / 1e6), thousands = Math.floor((n % 1e6) / 1000), rest = n % 1000;
  if (millions) parts.push(scale(millions, 'مليون', 'مليونان', 'ملايين'));
  if (thousands) parts.push(scale(thousands, 'ألف', 'ألفان', 'آلاف'));
  if (rest) parts.push(below1000(rest));
  return parts.join(' و');
}

// 12500.5 -> "اثنا عشر ألف وخمسمائة جنيه مصري وخمسون قرشًا لا غير"
function amountWords(amount) {
  const total = Math.round(Number(amount || 0) * 100);
  const pounds = Math.floor(total / 100), piasters = total % 100;
  let s = `${intWords(pounds)} جنيه مصري`;
  if (piasters) s += ` و${intWords(piasters)} قرش`;
  return `${s} لا غير`;
}

const fmtNum = (n, d = 2) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: d });
const sumBy = (arr, key) => (arr || []).reduce((a, x) => a + Number(x[key] || 0), 0);
const rowTotal = (bySize) => Object.values(bySize || {}).reduce((a, v) => a + Number(v || 0), 0);

module.exports = function register(Handlebars) {
  Handlebars.registerHelper({
    inc: (i) => i + 1,
    fmt: (n) => fmtNum(n),
    money: (n) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    mul: (a, b) => Number(a || 0) * Number(b || 0),
    sum: (arr, key) => sumBy(arr, key),
    sumLen: (arr, key) => (arr || []).reduce((a, x) => a + (x[key] || []).length, 0),
    join: (arr, sep) => (arr || []).map((x) => fmtNum(x)).join(sep),
    rowTotal: (bySize) => rowTotal(bySize),
    gridTotal: (lines) => (lines || []).reduce((a, l) => a + rowTotal(l.bySize), 0),
    colTotal: (lines, size) => (lines || []).reduce((a, l) => a + Number((l.bySize || {})[size] || 0), 0) || '–',
    sizeCell: (bySize, size) => {
      const v = Number((bySize || {})[size] || 0);
      return v ? `<td class="sz num">${v}</td>` : `<td class="sz zero">–</td>`;
    },
    invoiceTotal: (lines, discount) =>
      (lines || []).reduce((a, l) => a + Number(l.pieces || 0) * Number(l.unitPrice || 0), 0) - Number(discount || 0),
    amountWords: (n) => amountWords(n),
    // Pads short documents with empty ruled rows, like the paper books.
    blank: (lines, min) => Array.from({ length: Math.max(0, min - (lines || []).length) }),
    times: function (n, opts) { return Array.from({ length: n }).map(() => opts.fn(this)).join(''); },
  });
};
module.exports.amountWords = amountWords;
