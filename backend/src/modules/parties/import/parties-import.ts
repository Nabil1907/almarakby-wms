import { Injectable } from '@nestjs/common';
import type { CustomerType } from '@prisma/client';
import { buildSearchText, normalizeSearch } from '../../../common/arabic-search';
import { ENUM_LABELS } from '../../../common/labels.ar';
import { ENUM_LABELS_EN } from '../../../common/labels.en';
import { cleanName, isArabicName, isEnglishName } from '../../../common/names';
import { normalizePhone } from '../../../common/phone';
import {
  ImportCommitError,
  type ImportColumn,
  type ImportRowError,
  type Importer,
  type RawRow,
} from '../../imports/import.types';
import { PartyRepository } from '../party.repository';
import { CurrencyRepository } from '../../settings/currency.repository';

interface PartyRow {
  row: number;
  nameAr: string;
  nameEn: string | null;
  phone: string | null;
  notes: string | null;
}
export interface CustomerImportRow extends PartyRow {
  type: CustomerType;
}
export interface SupplierImportRow extends PartyRow {
  country: string | null;
  currencyCode: string;
}
export interface WorkshopImportRow extends PartyRow {
  jobType: string | null;
}

const NOTES: ImportColumn = {
  key: 'notes',
  header: 'ملاحظات',
  headerEn: 'Notes',
  required: false,
  hint: 'نص حر',
};
const PHONE: ImportColumn = {
  key: 'phone',
  header: 'الهاتف',
  headerEn: 'Phone',
  required: false,
  hint: 'مثل 01012345678',
};
const NAME_EN: ImportColumn = {
  key: 'nameEn',
  header: 'الاسم بالإنجليزي',
  headerEn: 'English name',
  required: false,
  hint: 'اختياري. حروف إنجليزية وأرقام فقط',
};

const CUSTOMER_TYPE_LABELS = ENUM_LABELS.CustomerType as Record<CustomerType, string>;
const CUSTOMER_TYPE_LABELS_EN = ENUM_LABELS_EN.CustomerType as Record<CustomerType, string>;

/** The normalised Arabic names already in a table (searchText also holds the English name, so it is not used here). */
const normalizedNames = (names: string[]) => new Set(names.map(normalizeSearch));

/** Shared checks: name + phone, and the "already exists" rule (a bulk load must not double-load). */
function checkCommon(
  row: number,
  cells: Record<string, string>,
  header: (k: string) => string,
  existing: Set<string>,
  seen: Set<string>,
) {
  const errs: ImportRowError[] = [];
  const err = (key: string, message: string) => errs.push({ row, column: header(key), message });
  const nameAr = cleanName(cells.nameAr ?? '');
  if (nameAr.length < 2 || !isArabicName(nameAr))
    err('nameAr', 'الاسم بالعربي مطلوب ويجب أن يحتوي على حروف عربية');
  else {
    const key = normalizeSearch(nameAr);
    if (existing.has(key)) err('nameAr', 'الاسم موجود بالفعل في النظام');
    else if (seen.has(key)) err('nameAr', 'الاسم مكرر داخل الملف');
  }
  const nameEn = cleanName(cells.nameEn ?? '') || null;
  if (nameEn && !isEnglishName(nameEn))
    err('nameEn', 'الاسم بالإنجليزي يقبل حروفًا إنجليزية وأرقامًا ومسافات و - . , ( ) & / فقط');
  let phone: string | null = null;
  if ((cells.phone ?? '').trim()) {
    phone = normalizePhone(cells.phone);
    if (!phone) err('phone', 'رقم الهاتف غير صالح');
  }
  return { errs, err, nameAr, nameEn, phone, notes: (cells.notes ?? '').trim() || null };
}

@Injectable()
export class CustomersImporter implements Importer<CustomerImportRow> {
  columns: ImportColumn[] = [
    {
      key: 'nameAr',
      header: 'اسم العميل',
      headerEn: 'Customer name',
      required: true,
      hint: 'الاسم بالعربي',
    },
    NAME_EN,
    {
      key: 'type',
      header: 'النوع',
      headerEn: 'Type',
      required: true,
      hint: 'جملة أو قطاعي أو شركات',
      list: 'customerTypes',
    },
    PHONE,
    NOTES,
  ];
  private header = (k: string) => this.columns.find((c) => c.key === k)!.header;

  constructor(private readonly parties: PartyRepository) {}

  private async existingNames() {
    return normalizedNames(await this.parties.findArabicNames('customer'));
  }

  async validate(rows: RawRow[]) {
    const existing = await this.existingNames();
    const seen = new Set<string>();
    const valid: CustomerImportRow[] = [];
    const errors: ImportRowError[] = [];
    for (const { row, cells } of rows) {
      const c = checkCommon(row, cells, this.header, existing, seen);
      const label = (cells.type ?? '').trim();
      const type = (Object.keys(CUSTOMER_TYPE_LABELS) as CustomerType[]).find(
        (t) =>
          t.toLowerCase() === label.toLowerCase() ||
          CUSTOMER_TYPE_LABELS[t] === label ||
          CUSTOMER_TYPE_LABELS_EN[t].toLowerCase() === label.toLowerCase(),
      );
      if (!label) c.err('type', 'النوع مطلوب');
      else if (!type) c.err('type', 'النوع غير معروف. اختر جملة أو قطاعي أو شركات');
      if (c.errs.length) errors.push(...c.errs);
      else {
        seen.add(normalizeSearch(c.nameAr));
        valid.push({
          row,
          nameAr: c.nameAr,
          nameEn: c.nameEn,
          type: type!,
          phone: c.phone,
          notes: c.notes,
        });
      }
    }
    return { valid, errors };
  }

  async commit(rows: CustomerImportRow[], userId: string | undefined) {
    const existing = await this.existingNames();
    for (const r of rows) {
      if (existing.has(normalizeSearch(r.nameAr)))
        throw new ImportCommitError({
          row: r.row,
          column: this.header('nameAr'),
          message: 'الاسم أُضيف إلى النظام بعد الفحص',
        });
      await this.parties.createCustomer({
        nameAr: r.nameAr,
        nameEn: r.nameEn,
        type: r.type,
        phone: r.phone,
        notes: r.notes,
        searchText: buildSearchText(r.nameAr, r.nameEn),
        createdById: userId,
      });
    }
    return { rows: rows.length, created: rows.length };
  }
}

@Injectable()
export class SuppliersImporter implements Importer<SupplierImportRow> {
  columns: ImportColumn[] = [
    {
      key: 'nameAr',
      header: 'اسم المورد',
      headerEn: 'Supplier name',
      required: true,
      hint: 'الاسم بالعربي',
    },
    NAME_EN,
    { key: 'country', header: 'الدولة', headerEn: 'Country', required: false, hint: 'مثل: تركيا' },
    {
      key: 'currency',
      header: 'العملة',
      headerEn: 'Currency',
      required: true,
      hint: 'اختر من القائمة (USD وغيرها)',
      list: 'currencies',
    },
    PHONE,
    NOTES,
  ];
  private header = (k: string) => this.columns.find((c) => c.key === k)!.header;

  constructor(
    private readonly parties: PartyRepository,
    private readonly currencies: CurrencyRepository,
  ) {}

  private async existingNames() {
    return normalizedNames(await this.parties.findArabicNames('supplier'));
  }

  async validate(rows: RawRow[]) {
    const [sup, currencies] = await Promise.all([this.existingNames(), this.currencies.findAll()]);
    const existing = sup;
    const seen = new Set<string>();
    const valid: SupplierImportRow[] = [];
    const errors: ImportRowError[] = [];
    for (const { row, cells } of rows) {
      const c = checkCommon(row, cells, this.header, existing, seen);
      const code = (cells.currency ?? '').trim().toUpperCase();
      if (!code) c.err('currency', 'العملة مطلوبة');
      else if (!currencies.some((x) => x.code === code))
        c.err('currency', 'العملة غير موجودة أو موقوفة');
      if (c.errs.length) errors.push(...c.errs);
      else {
        seen.add(normalizeSearch(c.nameAr));
        valid.push({
          row,
          nameAr: c.nameAr,
          nameEn: c.nameEn,
          country: (cells.country ?? '').trim() || null,
          currencyCode: code,
          phone: c.phone,
          notes: c.notes,
        });
      }
    }
    return { valid, errors };
  }

  async commit(rows: SupplierImportRow[], userId: string | undefined) {
    const existing = await this.existingNames();
    for (const r of rows) {
      if (existing.has(normalizeSearch(r.nameAr)))
        throw new ImportCommitError({
          row: r.row,
          column: this.header('nameAr'),
          message: 'الاسم أُضيف إلى النظام بعد الفحص',
        });
      const cur = await this.currencies.findByCode(r.currencyCode);
      if (!cur?.isActive)
        throw new ImportCommitError({
          row: r.row,
          column: this.header('currency'),
          message: 'العملة أُوقفت بعد الفحص',
        });
      await this.parties.createSupplier({
        nameAr: r.nameAr,
        nameEn: r.nameEn,
        country: r.country,
        currencyCode: r.currencyCode,
        phone: r.phone,
        notes: r.notes,
        searchText: buildSearchText(r.nameAr, r.nameEn),
        createdById: userId,
      });
    }
    return { rows: rows.length, created: rows.length };
  }
}

@Injectable()
export class WorkshopsImporter implements Importer<WorkshopImportRow> {
  columns: ImportColumn[] = [
    {
      key: 'nameAr',
      header: 'اسم الورشة',
      headerEn: 'Workshop name',
      required: true,
      hint: 'الاسم بالعربي',
    },
    NAME_EN,
    {
      key: 'jobType',
      header: 'نوع الشغل',
      headerEn: 'Job type',
      required: false,
      hint: 'مثل: تطريز، كي',
    },
    PHONE,
    NOTES,
  ];
  private header = (k: string) => this.columns.find((c) => c.key === k)!.header;

  constructor(private readonly parties: PartyRepository) {}

  private async existingNames() {
    return normalizedNames(await this.parties.findArabicNames('workshop'));
  }

  async validate(rows: RawRow[]) {
    const existing = await this.existingNames();
    const seen = new Set<string>();
    const valid: WorkshopImportRow[] = [];
    const errors: ImportRowError[] = [];
    for (const { row, cells } of rows) {
      const c = checkCommon(row, cells, this.header, existing, seen);
      if (c.errs.length) errors.push(...c.errs);
      else {
        seen.add(normalizeSearch(c.nameAr));
        valid.push({
          row,
          nameAr: c.nameAr,
          nameEn: c.nameEn,
          jobType: (cells.jobType ?? '').trim() || null,
          phone: c.phone,
          notes: c.notes,
        });
      }
    }
    return { valid, errors };
  }

  async commit(rows: WorkshopImportRow[], userId: string | undefined) {
    const existing = await this.existingNames();
    for (const r of rows) {
      if (existing.has(normalizeSearch(r.nameAr)))
        throw new ImportCommitError({
          row: r.row,
          column: this.header('nameAr'),
          message: 'الاسم أُضيف إلى النظام بعد الفحص',
        });
      await this.parties.createWorkshop({
        nameAr: r.nameAr,
        nameEn: r.nameEn,
        jobType: r.jobType,
        phone: r.phone,
        notes: r.notes,
        searchText: buildSearchText(r.nameAr, r.nameEn),
        createdById: userId,
      });
    }
    return { rows: rows.length, created: rows.length };
  }
}
