import { Injectable } from '@nestjs/common';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import type { UpdateSettingsDto } from './settings.dto';
import { SettingRepository } from './setting.repository';

/** The typed settings. Anything not listed here is not editable from the UI. */
export const SETTING_DEFAULTS = {
  'numbering.resetYearly': true,
  'notifications.dailySummaryTime': '20:00',
  'approvals.escalateAfterHours': 24,
  'company.nameAr': '',
  'company.taxId': '',
  'company.commercialRegister': '',
  'labels.widthMm': 50,
  'labels.heightMm': 30,
  /** Sprint 4 fix 0.1: a refresh token rotated less than this long ago may be presented again
   *  (two tabs racing) without being treated as theft. */
  'auth.refreshGraceSeconds': 30,
  /** Sprint 4 Part 1: a roll's measured length differing from the supplier's by more than this
   *  percentage needs the submitter to confirm (usually a typing mistake). */
  'receipts.lengthWarnPercent': 10,
  /** The company name printed under the logo on every document (print-templates/MUST-MATCH-PROMPT.md
   *  reminder #3: "Company name under the logo: المراكبي"). The ADAM'S legal entity name was a wrong
   *  assumption from an earlier pass — this pack's samples all use "المراكبي" and nothing else in the
   *  codebase depends on the old value, so it's corrected here rather than kept "for compatibility". */
  'company.legalNameAr': 'المراكبي',
  'company.legalNameEn': 'ELMARAKBY',
  'company.brandLine': 'ELMARAKBY',
  /** Attachment id of an uploaded logo, or 'default' to use the bundled Elmarakby PNG. */
  'company.logoDark': 'default',
  'company.logoLight': 'default',
  /** JSON-encoded `{ labelAr, labelEn }[]`: one printed page per copy, per document type. */
  // The second copy of RECEIPT/ISSUE goes to Mr. Mohamed Gamal but carries NO label — never
  // "صورة - أ. محمد جمال" (print-templates/MUST-MATCH-PROMPT.md reminder #10).
  'print.copies.RECEIPT':
    '[{"labelAr":"الأصل - المخزن","labelEn":"Original - Warehouse"},{"labelAr":"","labelEn":""}]',
  'print.copies.ISSUE':
    '[{"labelAr":"الأصل - المخزن النهائي","labelEn":"Original - Finished Goods Store"},{"labelAr":"","labelEn":""}]',
  /** Fabric issues and supplier returns: the fabric store keeps the original, not the finished store. */
  'print.copies.FABRIC_ISSUE':
    '[{"labelAr":"الأصل - المخزن","labelEn":"Original - Warehouse"},{"labelAr":"","labelEn":""}]',
  'print.copies.INVOICE':
    '[{"labelAr":"الأصل - العميل","labelEn":"Original - Customer"},{"labelAr":"صورة - الحسابات","labelEn":"Copy - Accounts"}]',
  'print.copies.DELIVERY_NOTE':
    '[{"labelAr":"الأصل - الحسابات","labelEn":"Original - Accounts"},{"labelAr":"صورة - العميل","labelEn":"Copy - Customer"}]',
  // finished-receipt and transfer both go between two stores that each keep their own copy — neither
  // one is Mr. Mohamed Gamal's stub, so unlike RECEIPT/ISSUE/FINISHED_ISSUE no copy here is blank.
  'print.copies.FINISHED_RECEIPT':
    '[{"labelAr":"الأصل - المخزن النهائي","labelEn":"Original - Finished goods store"},{"labelAr":"صورة - القص","labelEn":"Copy - Cutting floor"}]',
  'print.copies.TRANSFER':
    '[{"labelAr":"الأصل - المخزن المحوِّل","labelEn":"Original - Sending store"},{"labelAr":"صورة - المخزن المستلم","labelEn":"Copy - Receiving store"}]',
  // The production papers stay with the pieces and with the supervisor: one copy, without a label.
  'print.copies.PRODUCTION_CARD': '[{"labelAr":"","labelEn":""}]',
  'print.copies.PRODUCTION_WEEKLY': '[{"labelAr":"","labelEn":""}]',
  /** While paper and system run side by side, the receipt form requires the paper serial number. */
  'pilot.requirePaperSerial': true,
  /** حسابات العملاء: off until the owner chooses its rules. Nothing else depends on it. */
  'customerAccounts.enabled': false,
} as const;

export type SettingKey = keyof typeof SETTING_DEFAULTS;
export type SettingsMap = {
  -readonly [K in SettingKey]: (typeof SETTING_DEFAULTS)[K] extends boolean
    ? boolean
    : (typeof SETTING_DEFAULTS)[K] extends number
      ? number
      : string;
};

/** Keys the UI may write directly (`numbering.resetYearly` is read-only for now; the two logo keys
 *  are written only by `BrandService.setLogo`, which stores an attachment id, not free text). */
const WRITABLE: Exclude<
  SettingKey,
  'numbering.resetYearly' | 'company.logoDark' | 'company.logoLight'
>[] = [
  'notifications.dailySummaryTime',
  'approvals.escalateAfterHours',
  'company.nameAr',
  'company.taxId',
  'company.commercialRegister',
  'labels.widthMm',
  'labels.heightMm',
  'auth.refreshGraceSeconds',
  'receipts.lengthWarnPercent',
  'company.legalNameAr',
  'company.legalNameEn',
  'company.brandLine',
  'print.copies.RECEIPT',
  'print.copies.ISSUE',
  'print.copies.FABRIC_ISSUE',
  'print.copies.INVOICE',
  'print.copies.DELIVERY_NOTE',
  'print.copies.FINISHED_RECEIPT',
  'print.copies.TRANSFER',
  'print.copies.PRODUCTION_CARD',
  'print.copies.PRODUCTION_WEEKLY',
  'pilot.requirePaperSerial',
  'customerAccounts.enabled',
];

@Injectable()
export class SettingsService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly settings: SettingRepository,
    private readonly audit: AuditService,
    private readonly ctx: RequestContext,
  ) {}

  async getAll(): Promise<SettingsMap> {
    const rows = await this.settings.findByKeys(Object.keys(SETTING_DEFAULTS));
    const out: Record<string, unknown> = { ...SETTING_DEFAULTS };
    for (const r of rows) out[r.key] = r.value;
    return out as SettingsMap;
  }

  update(dto: UpdateSettingsDto) {
    return this.tx.run(async () => {
      const rows = await this.settings.findByKeys(WRITABLE);
      const current: Record<string, unknown> = { ...SETTING_DEFAULTS };
      for (const r of rows) current[r.key] = r.value;
      const before: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};
      for (const key of WRITABLE) {
        const v = dto[key];
        if (v === undefined || v === current[key]) continue;
        before[key] = current[key];
        after[key] = v;
        await this.settings.save(key, v, this.ctx.userId);
      }
      await this.audit.record({
        action: 'settings.manage',
        entityType: 'Setting',
        entityId: 'settings',
        before,
        after,
      });
      return { ...current, ...after } as SettingsMap;
    });
  }
}
