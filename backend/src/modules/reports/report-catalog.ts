/** How a cell is read, shown and written to Excel. `name` reads `<key>Ar` / `<key>En` from the row. */
export type ColumnType = 'name' | 'code' | 'qty' | 'int' | 'money' | 'date';

export interface ReportColumn {
  key: string;
  ar: string;
  en: string;
  type: ColumnType;
  /** Summed at the foot. Never set for a quantity: metres and pieces do not add up. */
  total?: boolean;
}

export type ReportFilter = 'factory' | 'warehouse' | 'dates' | 'search' | 'days';

export interface ReportDefinition {
  key: ReportKey;
  ar: string;
  en: string;
  /** What it counts, in one line under the title. */
  noteAr: string;
  noteEn: string;
  filters: ReportFilter[];
  columns: ReportColumn[];
}

export const REPORT_KEYS = [
  'stock-value',
  'item-movement',
  'customer-fabric',
  'series',
  'sales',
  'slow-stock',
  'shortages',
  'losses',
  'craftsmen-output',
  'series-in-production',
] as const;
export type ReportKey = (typeof REPORT_KEYS)[number];

const FACTORY: ReportColumn = { key: 'factory', ar: 'المصنع', en: 'Factory', type: 'name' };
const WAREHOUSE: ReportColumn = { key: 'warehouse', ar: 'المخزن', en: 'Warehouse', type: 'name' };
const CODE: ReportColumn = { key: 'code', ar: 'الكود', en: 'Code', type: 'code' };
const ITEM: ReportColumn = { key: 'item', ar: 'الصنف', en: 'Item', type: 'name' };
const UNIT: ReportColumn = { key: 'unit', ar: 'الوحدة', en: 'Unit', type: 'name' };
const OWNER: ReportColumn = { key: 'owner', ar: 'ملك', en: 'Owner', type: 'name' };
const CUSTOMER: ReportColumn = { key: 'customer', ar: 'العميل', en: 'Customer', type: 'name' };
const DOC: ReportColumn = { key: 'docNo', ar: 'المستند', en: 'Document', type: 'code' };
const DATE: ReportColumn = { key: 'date', ar: 'التاريخ', en: 'Date', type: 'date' };
const SERIES: ReportColumn = { key: 'series', ar: 'السري', en: 'Series', type: 'code' };
const PART: ReportColumn = { key: 'part', ar: 'القطعة', en: 'Part', type: 'name' };
const qty = (key: string, ar: string, en: string): ReportColumn => ({ key, ar, en, type: 'qty' });
const int = (key: string, ar: string, en: string): ReportColumn => ({
  key,
  ar,
  en,
  type: 'int',
  total: true,
});
const money = (key: string, ar: string, en: string): ReportColumn => ({
  key,
  ar,
  en,
  type: 'money',
  total: true,
});

export const REPORTS: readonly ReportDefinition[] = [
  {
    key: 'stock-value',
    ar: 'رصيد وقيمة المخزون',
    en: 'Stock and its value',
    noteAr: 'اللي موجود دلوقتي. قماش العملاء بيتعد من غير قيمة.',
    noteEn: "What is in the stores now. Customers' fabric is counted without a value.",
    filters: ['factory', 'warehouse'],
    columns: [
      FACTORY,
      WAREHOUSE,
      { key: 'category', ar: 'النوع', en: 'Category', type: 'name' },
      OWNER,
      int('items', 'عدد الأصناف', 'Items'),
      int('rolls', 'أتواب', 'Rolls'),
      qty('qty', 'الكمية', 'Quantity'),
      UNIT,
      money('value', 'القيمة', 'Value'),
      int('uncosted', 'أصناف من غير تكلفة', 'Items without a cost'),
    ],
  },
  {
    key: 'item-movement',
    ar: 'حركة الأصناف',
    en: 'Item movement',
    noteAr: 'أول المدة، اللي دخل، اللي خرج، وآخر المدة لكل صنف في كل مخزن.',
    noteEn: 'Opening, in, out and closing of each item in each warehouse.',
    filters: ['factory', 'warehouse', 'dates', 'search'],
    columns: [
      CODE,
      ITEM,
      FACTORY,
      WAREHOUSE,
      OWNER,
      qty('opening', 'أول المدة', 'Opening'),
      qty('in', 'دخل', 'In'),
      qty('out', 'خرج', 'Out'),
      qty('closing', 'آخر المدة', 'Closing'),
      UNIT,
    ],
  },
  {
    key: 'customer-fabric',
    ar: 'قماش العملاء',
    en: "Customers' fabric",
    noteAr: 'اللي استلمناه من كل عميل، واللي اتصرف، والباقي عندنا.',
    noteEn: 'What each customer gave us, what was issued, and what is left.',
    filters: ['factory', 'warehouse', 'search'],
    columns: [
      CUSTOMER,
      CODE,
      ITEM,
      WAREHOUSE,
      qty('received', 'استلمنا', 'Received'),
      qty('issued', 'اتصرف', 'Issued'),
      qty('back', 'رجع', 'Came back'),
      qty('other', 'تحويل وجرد وهالك', 'Moved, counted, scrapped'),
      qty('remaining', 'الباقي', 'Remaining'),
      UNIT,
    ],
  },
  {
    key: 'series',
    ar: 'السريهات: المخطط والمستلم',
    en: 'Series: planned and received',
    noteAr: 'بالقطعة، لكل موديل في السري. الفرق بالسالب معناه إن المستلم أكتر.',
    noteEn: 'In pieces, per model. A negative difference means more came than planned.',
    filters: ['factory', 'dates', 'search'],
    columns: [
      SERIES,
      FACTORY,
      DATE,
      CUSTOMER,
      CODE,
      ITEM,
      int('planned', 'المخطط', 'Planned'),
      int('received', 'المستلم', 'Received'),
      int('difference', 'الفرق', 'Difference'),
      { key: 'state', ar: 'الحالة', en: 'State', type: 'name' },
    ],
  },
  {
    key: 'sales',
    ar: 'المبيعات بالعميل والموديل',
    en: 'Sales by customer and model',
    noteAr: 'من الفواتير غير الملغية. المرتجع ظاهر لوحده ومش مخصوم من المبلغ.',
    noteEn: 'From invoices that are not cancelled. Returns stand alone and are not deducted.',
    filters: ['factory', 'dates', 'search'],
    columns: [
      CUSTOMER,
      CODE,
      ITEM,
      int('invoices', 'فواتير', 'Invoices'),
      qty('qty', 'الكمية', 'Quantity'),
      qty('returned', 'المرتجع', 'Returned'),
      UNIT,
      money('amount', 'المبلغ', 'Amount'),
    ],
  },
  {
    key: 'slow-stock',
    ar: 'الأصناف الراكدة',
    en: 'Slow stock',
    noteAr: 'بضاعة الشركة اللي ماخرجش منها حاجة من المدة المختارة.',
    noteEn: "The company's goods that nothing was issued from for the chosen time.",
    filters: ['factory', 'warehouse', 'days', 'search'],
    columns: [
      CODE,
      ITEM,
      WAREHOUSE,
      { key: 'date', ar: 'آخر خروج', en: 'Last out', type: 'date' },
      { key: 'days', ar: 'راكد من (يوم)', en: 'Idle days', type: 'int' },
      qty('qty', 'الكمية', 'Quantity'),
      UNIT,
      money('value', 'القيمة', 'Value'),
    ],
  },
  {
    key: 'shortages',
    ar: 'عجز الاستلام',
    en: 'Receipt shortages',
    noteAr: 'اللي في فاتورة المورد وماوصلش، والقرار فيه.',
    noteEn: "What was on the supplier's invoice and did not arrive, and the decision on it.",
    filters: ['factory', 'warehouse', 'dates', 'search'],
    columns: [
      DOC,
      DATE,
      { key: 'party', ar: 'المورد أو العميل', en: 'Supplier or customer', type: 'name' },
      CODE,
      ITEM,
      qty('expected', 'في الفاتورة', 'Invoiced'),
      qty('actual', 'وصل', 'Arrived'),
      qty('missing', 'ناقص', 'Missing'),
      UNIT,
      { key: 'decision', ar: 'القرار', en: 'Decision', type: 'name' },
    ],
  },
  {
    key: 'losses',
    ar: 'الهالك وفروق الجرد والتحويل',
    en: 'Scrap, count and transfer differences',
    noteAr: 'بالسالب اللي راح، وبالموجب اللي زاد في الجرد.',
    noteEn: 'Negative is what was lost, positive is what a count found.',
    filters: ['factory', 'warehouse', 'dates', 'search'],
    columns: [
      { key: 'kind', ar: 'السبب', en: 'Cause', type: 'name' },
      DOC,
      DATE,
      WAREHOUSE,
      OWNER,
      CODE,
      ITEM,
      qty('qty', 'الكمية', 'Quantity'),
      UNIT,
      money('value', 'القيمة', 'Value'),
    ],
  },
  {
    key: 'craftsmen-output',
    ar: 'إنتاج الصنايعية',
    en: 'Output of the craftsmen',
    noteAr: 'كل صنايعي عمل كام، على أنهي مكنة وفي أنهي خطوة، لكل سري.',
    noteEn: 'How much each craftsman made, on which machine and step, for each series.',
    filters: ['factory', 'dates', 'search'],
    columns: [
      { key: 'worker', ar: 'الصنايعي', en: 'Craftsman', type: 'name' },
      FACTORY,
      { key: 'machine', ar: 'المكنة', en: 'Machine', type: 'name' },
      { key: 'step', ar: 'الخطوة', en: 'Step', type: 'name' },
      PART,
      SERIES,
      int('count', 'العدد', 'Count'),
    ],
  },
  {
    key: 'series-in-production',
    ar: 'السريهات تحت التشغيل',
    en: 'Series in production',
    noteAr: 'كل سري واقف في أنهي مرحلة دلوقتي، ومن كام يوم. الجمعة والحد مش محسوبين.',
    noteEn:
      'The stage each series is in now, and for how many days. Fridays and Sundays are not counted.',
    filters: ['factory', 'search'],
    columns: [
      SERIES,
      FACTORY,
      CODE,
      ITEM,
      PART,
      { key: 'stage', ar: 'المرحلة', en: 'Stage', type: 'name' },
      // Not summed: the jackets and the trousers of one suit are two rows.
      { key: 'count', ar: 'العدد', en: 'Count', type: 'int' },
      { key: 'days', ar: 'أيام في المرحلة', en: 'Days in the stage', type: 'int' },
      { key: 'late', ar: 'متأخر؟', en: 'Late?', type: 'name' },
    ],
  },
];
