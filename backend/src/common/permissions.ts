/**
 * Permission catalog — single source of truth.
 * The seed syncs these rows into the `permissions` table; the frontend reads them
 * from GET /meta/permissions. Never hardcode a key anywhere else as a free string:
 * use `PermissionKey`.
 */

export const PERMISSION_MODULES = [
  'stock',
  'receipts',
  'finished',
  'production',
  'wages',
  'sales',
  'fabric',
  'transfers',
  'counts',
  'outwork',
  'master_data',
  'accounts',
  'reports',
  'admin',
] as const;

export type PermissionModule = (typeof PERMISSION_MODULES)[number];

export interface PermissionDef {
  module: PermissionModule;
  nameAr: string;
  nameEn: string;
  description?: string;
}

export const PERMISSIONS = {
  // stock
  'stock.view': { module: 'stock', nameAr: 'عرض المخزون', nameEn: 'View stock' },
  'rolls.view': { module: 'stock', nameAr: 'عرض الأتواب', nameEn: 'View rolls' },
  'rolls.mark_remnant': {
    module: 'stock',
    nameAr: 'تحويل توب لفضلة',
    nameEn: 'Mark a roll as remnant',
  },
  'prices.view': { module: 'stock', nameAr: 'عرض الأسعار', nameEn: 'View prices' },
  'stock.opening_balance': {
    module: 'stock',
    nameAr: 'تجهيز الرصيد الافتتاحي',
    nameEn: 'Prepare the opening balance',
  },
  'stock.opening_balance.post': {
    module: 'stock',
    nameAr: 'اعتماد وترحيل الرصيد الافتتاحي',
    nameEn: 'Approve and post the opening balance',
  },
  'labels.print': { module: 'stock', nameAr: 'طباعة ليبل الأتواب', nameEn: 'Print roll labels' },
  'rolls.set_length': {
    module: 'stock',
    nameAr: 'تسجيل طول توب داخل بالوزن',
    nameEn: 'Record the length of a weighed roll',
  },
  'scrap.create': { module: 'stock', nameAr: 'إنشاء إذن هالك', nameEn: 'Create a scrap note' },
  'scrap.approve': { module: 'stock', nameAr: 'اعتماد إذن هالك', nameEn: 'Approve a scrap note' },
  'scrap.view': { module: 'stock', nameAr: 'عرض أذون الهالك', nameEn: 'View scrap notes' },
  'stock.integrity': {
    module: 'stock',
    nameAr: 'فحص سلامة المخزون',
    nameEn: 'Check stock integrity',
  },
  'stock.reclassify': {
    module: 'stock',
    nameAr: 'إعادة تصنيف قماش غير معروف',
    nameEn: 'Reclassify unclassified fabric',
  },

  // receipts
  'receipts.create': { module: 'receipts', nameAr: 'إنشاء إذن استلام', nameEn: 'Create a receipt' },
  'receipts.confirm': { module: 'receipts', nameAr: 'تأكيد الاستلام', nameEn: 'Confirm a receipt' },
  'receipts.decide_shortage': {
    module: 'receipts',
    nameAr: 'البت في عجز الاستلام',
    nameEn: 'Decide on receipt shortages',
  },
  'receipts.price': { module: 'receipts', nameAr: 'تسعير الاستلام', nameEn: 'Price a receipt' },
  'receipts.pay': {
    module: 'receipts',
    nameAr: 'تسجيل دفعات الشحنة',
    nameEn: 'Record shipment payments',
  },
  'receipts.landed_cost': {
    module: 'receipts',
    nameAr: 'إدخال تكاليف الشحن والجمارك',
    nameEn: 'Enter freight and customs costs',
  },
  'receipts.reverse': {
    module: 'receipts',
    nameAr: 'عكس إذن الاستلام',
    nameEn: 'Reverse a receipt',
  },

  // finished goods / orders / invoices (Sprint 5)
  'orders.create': {
    module: 'finished',
    nameAr: 'تسجيل أوردر العميل',
    nameEn: 'Record a customer order',
  },
  'orders.close': {
    module: 'finished',
    nameAr: 'قفل أو إلغاء الأوردر',
    nameEn: 'Close or cancel an order',
  },
  'finished.receive': {
    module: 'finished',
    nameAr: 'استلام بضاعة من الإنتاج',
    nameEn: 'Receive finished goods from production',
  },
  'finished.issue': {
    module: 'finished',
    nameAr: 'صرف بضاعة على أوردر',
    nameEn: 'Issue finished goods against an order',
  },
  'finished.reverse': {
    module: 'finished',
    nameAr: 'عكس إذن صرف أو استلام بضاعة جاهزة',
    nameEn: 'Reverse a finished goods issue or receipt',
  },
  'finished.view': {
    module: 'finished',
    nameAr: 'عرض أذون صرف البضاعة الجاهزة',
    nameEn: 'View finished goods issues',
  },
  'series.view': { module: 'finished', nameAr: 'عرض السريهات', nameEn: 'View series' },
  'series.reconcile': {
    module: 'finished',
    nameAr: 'تسوية فروق السري',
    nameEn: 'Reconcile series differences',
  },
  'series.manage': {
    module: 'finished',
    nameAr: 'فتح وتعديل السريهات',
    nameEn: 'Open and edit series',
  },
  'sales.invoice': {
    module: 'sales',
    nameAr: 'عمل وتعديل الفواتير',
    nameEn: 'Make and edit invoices',
  },
  'invoices.view': {
    module: 'sales',
    nameAr: 'عرض الفواتير وأذون التسليم',
    nameEn: 'View invoices and delivery notes',
  },
  'invoices.cancel': { module: 'sales', nameAr: 'إلغاء فاتورة', nameEn: 'Cancel an invoice' },
  'customer_returns.create': {
    module: 'sales',
    nameAr: 'استلام مرتجع عميل',
    nameEn: 'Receive a customer return',
  },
  'customer_returns.approve': {
    module: 'sales',
    nameAr: 'اعتماد مرتجع عميل',
    nameEn: 'Approve a customer return',
  },
  'customer_returns.view': {
    module: 'sales',
    nameAr: 'عرض مرتجعات العملاء',
    nameEn: 'View customer returns',
  },
  'prices.set': {
    module: 'sales',
    nameAr: 'إدارة قائمة الأسعار',
    nameEn: 'Maintain the price list',
  },
  'price_list.view': {
    module: 'sales',
    nameAr: 'عرض قائمة الأسعار',
    nameEn: 'View the price list',
  },
  'delivery_note.print': {
    module: 'sales',
    nameAr: 'طباعة إذن تسليم البضاعة',
    nameEn: 'Print the delivery note',
  },

  // production stages (مراحل التشغيل)
  'production.view': {
    module: 'production',
    nameAr: 'عرض مراحل التشغيل',
    nameEn: 'View production stages',
  },
  'production.move': {
    module: 'production',
    nameAr: 'تسليم الشغل بين المراحل',
    nameEn: 'Move work between stages',
  },
  'production.output': {
    module: 'production',
    nameAr: 'تسجيل إنتاج المكن وتغيير الصنايعي',
    nameEn: 'Record machine output and change the craftsman',
  },
  'production.setup': {
    module: 'production',
    nameAr: 'إعداد المراحل والمكن والصنايعية',
    nameEn: 'Set up stages, machines and craftsmen',
  },
  'production.reverse': {
    module: 'production',
    nameAr: 'إلغاء آخر حركة لأي مشرف',
    nameEn: 'Undo the last move of anyone',
  },
  'production.correct': {
    module: 'production',
    nameAr: 'تصحيح إنتاج أسبوع فات',
    nameEn: 'Correct the output of a past week',
  },

  // craftsmen's pay (الأجور)
  'wages.view': {
    module: 'wages',
    nameAr: 'عرض أسعار القطعة وأجور الصنايعية',
    nameEn: 'View piece prices and craftsmen pay',
  },
  'wages.advance': {
    module: 'wages',
    nameAr: 'تسجيل المصروف والسلف',
    nameEn: 'Record pocket money and advances',
  },
  'wages.pay': {
    module: 'wages',
    nameAr: 'صرف القبض وإلغاؤه',
    nameEn: 'Pay the craftsmen and cancel a payment',
  },
  'wages.prices': {
    module: 'wages',
    nameAr: 'تحديد أسعار القطعة وبداية الأجور',
    nameEn: 'Set piece prices and the week pay starts',
  },

  // fabric (Sprint 6: customer fabric orders, fabric issues, cutting returns, supplier returns)
  'fabric_orders.manage': {
    module: 'fabric',
    nameAr: 'إدارة طلبيات أقمشة العملاء',
    nameEn: 'Manage customer fabric orders',
  },
  'fabric.issue': {
    module: 'fabric',
    nameAr: 'إنشاء إذن صرف قماش',
    nameEn: 'Create a fabric issue',
  },
  'fabric_sales.view': {
    module: 'fabric',
    nameAr: 'عرض أذون بيع القماش',
    nameEn: 'View sold fabric issues',
  },
  'fabric.issue.approve': {
    module: 'fabric',
    nameAr: 'اعتماد إذن صرف قماش',
    nameEn: 'Approve a fabric issue',
  },
  'fabric.return_from_cutting': {
    module: 'fabric',
    nameAr: 'تسجيل رجوع بواقي من القص',
    nameEn: 'Record leftovers back from cutting',
  },
  'supplier_returns.create': {
    module: 'fabric',
    nameAr: 'إنشاء مرتجع مورد',
    nameEn: 'Create a supplier return',
  },
  'supplier_returns.approve': {
    module: 'fabric',
    nameAr: 'اعتماد مرتجع مورد',
    nameEn: 'Approve a supplier return',
  },

  // transfers
  'transfers.create': {
    module: 'transfers',
    nameAr: 'إنشاء إذن تحويل',
    nameEn: 'Create a transfer',
  },
  'transfers.approve': {
    module: 'transfers',
    nameAr: 'اعتماد التحويل والصرف للتشغيل',
    nameEn: 'Approve transfers and issues to WIP',
  },
  'transfers.send': { module: 'transfers', nameAr: 'إرسال التحويل', nameEn: 'Send a transfer' },
  'transfers.receive': {
    module: 'transfers',
    nameAr: 'استلام التحويل',
    nameEn: 'Receive a transfer',
  },
  'transfers.decide_diff': {
    module: 'transfers',
    nameAr: 'البت في فروق التحويل',
    nameEn: 'Decide on transfer differences',
  },

  // counts
  'counts.create': { module: 'counts', nameAr: 'إنشاء جرد', nameEn: 'Create a count' },
  'counts.view_system_qty': {
    module: 'counts',
    nameAr: 'عرض كمية النظام أثناء الجرد',
    nameEn: 'See system quantity during a count',
  },
  'counts.approve': {
    module: 'counts',
    nameAr: 'اعتماد فروق الجرد',
    nameEn: 'Approve count differences',
  },

  // outwork
  'outwork.dispatch': {
    module: 'outwork',
    nameAr: 'إرسال للتشغيل الخارجي',
    nameEn: 'Send to outwork',
  },
  'outwork.receive': {
    module: 'outwork',
    nameAr: 'استلام من التشغيل الخارجي',
    nameEn: 'Receive from outwork',
  },
  'customer_materials.manage': {
    module: 'outwork',
    nameAr: 'إدارة خامات العملاء',
    nameEn: 'Manage customer materials',
  },

  // master data
  'items.manage': { module: 'master_data', nameAr: 'إدارة الأصناف', nameEn: 'Manage items' },
  'items.add': {
    module: 'master_data',
    nameAr: 'إضافة كارتلة أو صنف جديد',
    nameEn: 'Add a new swatch card or item',
  },
  'items.complete': {
    module: 'master_data',
    nameAr: 'تحديد الصنف الحقيقي للكارتلة',
    nameEn: 'Give a swatch card its real item',
  },
  'items.edit_location': {
    module: 'master_data',
    nameAr: 'تعديل أماكن الأصناف',
    nameEn: 'Edit item locations',
  },
  'items.edit_min': {
    module: 'master_data',
    nameAr: 'تعديل حد الطلب',
    nameEn: 'Edit minimum levels',
  },
  'parties.manage': {
    module: 'master_data',
    nameAr: 'إدارة العملاء والموردين والورش',
    nameEn: 'Manage customers, suppliers and workshops',
  },
  'warehouses.manage': {
    module: 'master_data',
    nameAr: 'إدارة المخازن',
    nameEn: 'Manage warehouses',
  },

  // accounts
  'supplier_accounts.view': {
    module: 'accounts',
    nameAr: 'عرض حسابات الموردين',
    nameEn: 'View supplier accounts',
  },
  'supplier_accounts.pay': {
    module: 'accounts',
    nameAr: 'تسجيل وإلغاء دفعات الموردين',
    nameEn: 'Record and cancel supplier payments',
  },

  'customer_accounts.view': {
    module: 'accounts',
    nameAr: 'عرض حسابات العملاء',
    nameEn: 'View customer accounts',
  },
  'customer_accounts.pay': {
    module: 'accounts',
    nameAr: 'تسجيل وإلغاء دفعات العملاء',
    nameEn: 'Record and cancel customer payments',
  },

  // reports
  'reports.view': { module: 'reports', nameAr: 'عرض التقارير', nameEn: 'View reports' },
  'export.excel': { module: 'reports', nameAr: 'التصدير إلى إكسل', nameEn: 'Export to Excel' },

  // admin
  'users.manage': { module: 'admin', nameAr: 'إدارة المستخدمين', nameEn: 'Manage users' },
  'roles.manage': { module: 'admin', nameAr: 'إدارة الأدوار', nameEn: 'Manage roles' },
  'permissions.grant': {
    module: 'admin',
    nameAr: 'منح وتفويض الصلاحيات',
    nameEn: 'Grant and delegate permissions',
  },
  'audit.view': { module: 'admin', nameAr: 'عرض سجل التدقيق', nameEn: 'View the audit log' },
  'settings.manage': { module: 'admin', nameAr: 'إدارة الإعدادات', nameEn: 'Manage settings' },
  'imports.run': {
    module: 'admin',
    nameAr: 'الاستيراد من إكسل',
    nameEn: 'Import from Excel',
  },
} as const satisfies Record<string, PermissionDef>;

export type PermissionKey = keyof typeof PERMISSIONS;

export const PERMISSION_KEYS = Object.keys(PERMISSIONS) as PermissionKey[];

/**
 * Keys that set the system up instead of running the business. `super_admin` holds them; the `owner` role holds
 * every other key.
 */
export const TECHNICAL_KEYS: readonly PermissionKey[] = [
  'users.manage',
  'roles.manage',
  'permissions.grant',
  'audit.view',
  'settings.manage',
  'imports.run',
  'warehouses.manage',
  'items.manage',
  'items.edit_location',
  'stock.integrity',
];

export function isPermissionKey(value: string): value is PermissionKey {
  return Object.prototype.hasOwnProperty.call(PERMISSIONS, value);
}
