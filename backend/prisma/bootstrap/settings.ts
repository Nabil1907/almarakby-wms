import type { PrismaClient } from '@prisma/client';

const SETTINGS: Record<string, string | number | boolean> = {
  'numbering.resetYearly': true,
  'notifications.dailySummaryTime': '20:00',
  'approvals.escalateAfterHours': 24,
  'company.nameAr': 'المراكبي للملابس الجاهزة',
  'company.taxId': '',
  'company.commercialRegister': '',
  'company.legalNameAr': 'المراكبي',
  'company.legalNameEn': 'ELMARAKBY',
  'company.brandLine': 'ELMARAKBY',
  'company.logoDark': 'default',
  'company.logoLight': 'default',
  'print.copies.RECEIPT':
    '[{"labelAr":"الأصل - المخزن","labelEn":"Original - Warehouse"},{"labelAr":"","labelEn":""}]',
  'print.copies.ISSUE':
    '[{"labelAr":"الأصل - المخزن النهائي","labelEn":"Original - Finished Goods Store"},{"labelAr":"","labelEn":""}]',
  'print.copies.FABRIC_ISSUE':
    '[{"labelAr":"الأصل - المخزن","labelEn":"Original - Warehouse"},{"labelAr":"","labelEn":""}]',
  'print.copies.INVOICE':
    '[{"labelAr":"الأصل - العميل","labelEn":"Original - Customer"},{"labelAr":"صورة - الحسابات","labelEn":"Copy - Accounts"}]',
  'print.copies.DELIVERY_NOTE':
    '[{"labelAr":"الأصل - الحسابات","labelEn":"Original - Accounts"},{"labelAr":"صورة - العميل","labelEn":"Copy - Customer"}]',
  'print.copies.FINISHED_RECEIPT':
    '[{"labelAr":"الأصل - المخزن النهائي","labelEn":"Original - Finished goods store"},{"labelAr":"صورة - القص","labelEn":"Copy - Cutting floor"}]',
  'print.copies.TRANSFER':
    '[{"labelAr":"الأصل - المخزن المحوِّل","labelEn":"Original - Sending store"},{"labelAr":"صورة - المخزن المستلم","labelEn":"Copy - Receiving store"}]',
  'pilot.requirePaperSerial': true,
};

/** Defaults are only created, never overwritten, so admin changes survive a re-seed. */
export async function seedSettings(prisma: PrismaClient): Promise<void> {
  for (const [key, value] of Object.entries(SETTINGS)) {
    await prisma.setting.upsert({ where: { key }, update: {}, create: { key, value } });
  }
}
