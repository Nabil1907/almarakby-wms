const DOC_TYPE_LABELS: Record<string, { ar: string; en: string }> = {
  RECEIPT: { ar: 'استلام', en: 'Receipt' },
  TRANSFER: { ar: 'تحويل', en: 'Transfer' },
  COUNT: { ar: 'جرد', en: 'Count' },
  OUTWORK: { ar: 'تشغيل خارجي', en: 'Outwork' },
  CUSTOMER_RETURN: { ar: 'مرتجع عميل', en: 'Customer return' },
  SUPPLIER_RETURN: { ar: 'مرتجع مورد', en: 'Supplier return' },
  SCRAP: { ar: 'إذن هالك', en: 'Scrap' },
  OPENING_BALANCE: { ar: 'رصيد افتتاحي', en: 'Opening balance' },
  FINISHED_RECEIPT: { ar: 'إذن استلام منتج تام', en: 'Finished receipt' },
  FINISHED_ISSUE: { ar: 'إذن صرف منتج تام', en: 'Finished issue' },
  RECLASSIFICATION: { ar: 'إعادة تصنيف', en: 'Reclassification' },
  FABRIC_ISSUE: { ar: 'إذن صرف قماش', en: 'Fabric issue' },
  CUTTING_RETURN: { ar: 'رجوع بواقي من القص', en: 'Cutting return' },
};

export const docTypeLabel = (type: string) => DOC_TYPE_LABELS[type] ?? { ar: type, en: type };
