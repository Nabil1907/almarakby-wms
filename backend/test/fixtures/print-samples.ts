/**
 * Invented documents for the print tests, one per template: every name, number and price here is made up. The
 * approved samples hold real business data and stay out of the repository, so no test may depend on them.
 */
const common = {
  company: { legalNameAr: 'شركة تجريبية', addressAr: 'مصنع ألف · مصنع باء' },
  printedBy: 'مستخدم تجريبي',
  printedAt: '2030-01-15 10:00',
};
const copy = (labelAr: string, labelEn: string) => ({ labelAr, labelEn });
/** A copy with no name on it. */
const plain = copy('', '');
const suitSizes = [44, 46, 48, 50, 52, 54, 56, 58, 60, 62, 64];
const shirtSizes = Array.from({ length: 16 }, (_, i) => 38 + i * 2);

const invoiceLines = [
  {
    code: '901/1',
    itemName: 'بدلة تجريبية',
    colorName: 'أزرق — مقاسات 46 إلى 50',
    pieces: 9,
    unitPrice: 1000,
  },
  {
    code: '901/2',
    itemName: 'بدلة تجريبية',
    colorName: 'أخضر — مقاسات 46 إلى 50',
    pieces: 5,
    unitPrice: 1250.5,
  },
];

export const PRINT_SAMPLES: Record<string, Record<string, unknown>> = {
  'fabric-receipt': {
    ...common,
    copies: [copy('الأصل - المخزن', 'Original - Warehouse'), plain],
    doc: {
      number: 'F9-R-30/4',
      paperSerialNo: '00901',
      date: '2030-01-15',
      isCustomer: true,
      partyName: 'عميل تجريبي',
      supplierDeliveryNo: '9001',
      warehouse: 'مخزن تجريبي',
      deliveredBy: 'سائق تجريبي',
      receivedBy: 'أمين تجريبي',
      approvedBy: '',
    },
    lines: [
      {
        itemName: 'قماش تجريبي',
        owner: 'عميل: عميل تجريبي',
        design: '901',
        color: '001 أبيض',
        code: 'C90100199',
        rolls: [40, 42.5, 41.25],
        totalMeters: 123.75,
      },
      {
        itemName: 'قماش تجريبي',
        owner: 'عميل: عميل تجريبي',
        design: '901',
        color: '002 أسود',
        code: 'C90100299',
        rolls: [30],
        totalMeters: 30,
        notes: 'ملاحظة تجريبية',
      },
      // Nobody has measured this one yet.
      {
        itemName: 'قماش تجريبي',
        owner: 'عميل: عميل تجريبي',
        design: '901',
        color: '003 بيج',
        code: 'C90100399',
        rolls: [],
        totalMeters: 0,
      },
    ],
  },
  'fabric-issue': {
    ...common,
    copies: [copy('الأصل - المخزن', 'Original - Warehouse'), plain],
    doc: {
      number: 'F9-I-30/12',
      paperSerialNo: '00902',
      date: '2030-01-15',
      destination: 'قص تجريبي',
      workOrderNo: 'S901',
      recipientDocNo: '91',
      warehouse: 'مخزن تجريبي',
      receivedBy: 'مستلم تجريبي',
      issuedBy: 'أمين تجريبي',
      approvedBy: '',
    },
    lines: [
      {
        itemName: 'قماش تجريبي',
        owner: 'مصنع: تركي',
        design: '901',
        color: '001 أزرق',
        code: '901001T',
        rolls: [40, 41.5],
        totalMeters: 81.5,
      },
      // A lining has no owner and no design.
      {
        itemName: 'بطانة تجريبية',
        design: '—',
        color: '002 أسود',
        code: 'LINING-901',
        rolls: [90, 90],
        totalMeters: 180,
      },
    ],
  },
  'series-card': {
    ...common,
    copies: [null],
    sizes: suitSizes,
    doc: {
      number: 'S901',
      seriesNo: 'S901',
      factory: 'مصنع ألف',
      date: '2030-01-10',
      model: '901 — بدلة تجريبية',
      cuttingBy: '',
      storeBy: '',
      approvedBy: '',
    },
    lines: [
      {
        code: '901001T',
        design: '901',
        color: 'أزرق',
        hex: '#224488',
        meters: 100.5,
        bySize: { '46': 4, '48': 6, '50': 5 },
      },
      {
        code: '901002T',
        design: '901',
        color: 'أخضر',
        hex: '#228844',
        meters: 60,
        bySize: { '48': 3, '50': 3, '62': 1 },
      },
    ],
  },
  'finished-receipt': {
    ...common,
    copies: [
      copy('الأصل - المخزن النهائي', 'Original - Finished goods store'),
      copy('صورة - القص', 'Copy - Cutting floor'),
    ],
    sizes: suitSizes,
    doc: {
      number: 'F9-P-30/7',
      paperSerialNo: '0000903',
      date: '2030-01-15',
      source: 'قص تجريبي',
      seriesNo: 'S901',
      warehouse: 'مخزن نهائي تجريبي',
      deliveredBy: 'مسؤول تجريبي',
      receivedBy: 'أمين تجريبي',
      approvedBy: '',
      notes: 'باقي قطعتين في التشغيل.',
    },
    lines: [
      {
        itemName: 'بدلة تجريبية',
        colorName: 'أزرق',
        code: '901/1',
        bySize: { '46': 4, '48': 6, '50': 5 },
      },
      { itemName: 'بدلة تجريبية', colorName: 'أخضر', code: '901/2', bySize: { '48': 3, '50': 1 } },
    ],
  },
  'finished-issue': {
    ...common,
    copies: [copy('الأصل - المخزن النهائي', 'Original - Finished goods store'), plain],
    sizes: shirtSizes,
    doc: {
      number: 'F9-D-30/15',
      paperSerialNo: '0000904',
      date: '2030-01-15',
      customer: 'عميل تجريبي',
      orderNo: 'O-30/3',
      batch: 'الأولى',
      sets: 'طقمين من كل لون',
      warehouse: 'مخزن نهائي تجريبي',
      invoiceNo: '',
      remaining: 'طقم',
      issuedBy: 'أمين تجريبي',
      receivedBy: 'مندوب تجريبي',
    },
    lines: [
      {
        itemName: 'قميص تجريبي',
        colorName: 'أبيض',
        code: '902/1',
        bySize: { '38': 2, '44': 3, '68': 1 },
      },
      { itemName: 'قميص تجريبي', colorName: 'أزرق', code: '902/2', bySize: { '40': 2, '66': 1 } },
    ],
  },
  invoice: {
    ...common,
    copies: [
      copy('الأصل - العميل', 'Original - Customer'),
      copy('صورة - الحسابات', 'Copy - Accounts'),
    ],
    doc: {
      number: 'I-30/15',
      date: '2030-01-15',
      customer: 'عميل تجريبي',
      issueNo: 'F9-D-30/15',
      orderNo: 'O-30/3',
      sets: '2',
    },
    lines: invoiceLines,
  },
  'delivery-note': {
    ...common,
    copies: [
      copy('الأصل - الحسابات', 'Original - Accounts'),
      copy('صورة - العميل', 'Copy - Customer'),
    ],
    doc: {
      number: 'I-30/16',
      date: '2030-01-15',
      customer: 'عميل تجريبي',
      invoiceNo: 'I-30/16',
      issueNo: 'F9-D-30/16',
    },
    lines: invoiceLines,
  },
  transfer: {
    ...common,
    copies: [
      copy('الأصل - المخزن المحوِّل', 'Original - Sending store'),
      copy('صورة - المخزن المستلم', 'Copy - Receiving store'),
    ],
    sizes: suitSizes,
    doc: {
      number: 'F9-T-30/3',
      paperSerialNo: '',
      date: '2030-01-16',
      from: 'مصنع ألف',
      to: 'مصنع باء',
      seriesNo: '901',
      driver: 'سائق تجريبي',
      vehicle: 'أ ب ج 0000',
      reason: 'نقل تجريبي',
      sentBy: 'أمين مصنع ألف',
      receivedBy: 'أمين مصنع باء',
    },
    fabricLines: [
      {
        itemName: 'قماش تجريبي',
        owner: 'مصنع: تركي',
        design: '901',
        color: '001 أزرق',
        code: '901001T',
        rolls: [40, 41.5],
        totalMeters: 81.5,
      },
      {
        itemName: 'بطانة تجريبية',
        design: '—',
        color: '002 أسود',
        code: 'LINING-901',
        rolls: [90],
        totalMeters: 90,
      },
    ],
    finishedLines: [
      { itemName: 'بدلة تجريبية', colorName: 'أزرق', code: '901/1', bySize: { '48': 4, '50': 6 } },
    ],
  },
};
