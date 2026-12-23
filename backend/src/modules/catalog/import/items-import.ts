import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { buildSearchText, normalizeSearch } from '../../../common/arabic-search';
import { cleanName, isArabicName, isEnglishName } from '../../../common/names';
import { DECIMAL_6 } from '../catalog.dto';
import { formatVariantCode, maxVariantNumber } from '../item-codes';
import {
  ImportCommitError,
  type ImportColumn,
  type ImportRowError,
  type Importer,
  type RawRow,
} from '../../imports/import.types';
import { ItemBaseRepository } from '../item-base.repository';
import { ItemRepository } from '../item.repository';
import { CategoryRepository } from '../category.repository';
import { UnitRepository } from '../unit.repository';

export interface ItemImportRow {
  row: number;
  baseCode: string;
  baseName: string;
  baseNameEn: string;
  categoryId: string;
  stockUnitId: string;
  purchaseUnitId: string;
  purchaseFactor: string;
  origin: string | null;
  spec: string | null;
  variantNameAr: string;
  variantNameEn: string;
  minQty: string | null;
}

export const ITEM_COLUMNS: ImportColumn[] = [
  {
    key: 'baseCode',
    header: 'كود الصنف الأساسي',
    headerEn: 'Base code',
    required: true,
    hint: 'حرفان أو ثلاثة حروف إنجليزية، مثل TW',
  },
  {
    key: 'baseName',
    header: 'اسم الصنف الأساسي',
    headerEn: 'Base name (Arabic)',
    required: true,
    hint: 'مثل: صوف تركي',
  },
  {
    key: 'baseNameEn',
    header: 'اسم الصنف الأساسي بالإنجليزي',
    headerEn: 'Base name (English)',
    required: true,
    hint: 'مثل: Turkish Wool',
  },
  {
    key: 'category',
    header: 'النوع',
    headerEn: 'Category',
    required: true,
    hint: 'اختر من القائمة',
    list: 'categories',
  },
  {
    key: 'stockUnit',
    header: 'وحدة المخزون',
    headerEn: 'Stock unit',
    required: true,
    hint: 'اختر من القائمة',
    list: 'units',
  },
  {
    key: 'purchaseUnit',
    header: 'وحدة الشراء',
    headerEn: 'Purchase unit',
    required: false,
    hint: 'اتركها فارغة لو هي نفس وحدة المخزون',
    list: 'units',
  },
  {
    key: 'factor',
    header: 'معامل الشراء',
    headerEn: 'Purchase factor',
    required: false,
    hint: 'كم وحدة مخزون في وحدة الشراء (الجروس = 144). الافتراضي 1',
  },
  { key: 'origin', header: 'المنشأ', headerEn: 'Origin', required: false, hint: 'مثل: تركيا' },
  { key: 'spec', header: 'المواصفات', headerEn: 'Specification', required: false, hint: 'نص حر' },
  {
    key: 'variant',
    header: 'اللون أو المقاس',
    headerEn: 'Colour or size (Arabic)',
    required: true,
    hint: 'صف واحد لكل لون أو مقاس',
  },
  {
    key: 'variantEn',
    header: 'اللون أو المقاس بالإنجليزي',
    headerEn: 'Colour or size (English)',
    required: true,
    hint: 'مثل: Navy',
  },
  {
    key: 'minQty',
    header: 'الحد الأدنى',
    headerEn: 'Minimum level',
    required: false,
    hint: 'حد الطلب على مستوى الشركة (اختياري)',
  },
];
const H = Object.fromEntries(ITEM_COLUMNS.map((c) => [c.key, c.header])) as Record<string, string>;

const same = (a: string, b: string) => normalizeSearch(a) === normalizeSearch(b);

/** Items: one row per variant; bases are created when missing; codes are generated like everywhere else. */
@Injectable()
export class ItemsImporter implements Importer<ItemImportRow> {
  columns = ITEM_COLUMNS;

  constructor(
    private readonly bases: ItemBaseRepository,
    private readonly items: ItemRepository,
    private readonly categories: CategoryRepository,
    private readonly units: UnitRepository,
  ) {}

  async validate(rows: RawRow[]) {
    const [categories, units, bases] = await Promise.all([
      this.categories.findAll('true'),
      this.units.findAll('true'),
      this.bases.findAllWithVariantNames(),
    ]);
    const findRef = <T extends { id: string; code: string; nameAr: string; nameEn: string }>(
      list: T[],
      v: string,
    ) =>
      list.find(
        (x) =>
          x.code.toLowerCase() === v.toLowerCase() ||
          same(x.nameAr, v) ||
          x.nameEn.toLowerCase() === v.toLowerCase(),
      );
    const baseByCode = new Map(bases.map((b) => [b.code, b]));

    const errors: ImportRowError[] = [];
    const valid: ItemImportRow[] = [];
    const firstInFile = new Map<string, ItemImportRow>();
    const variantsInFile = new Set<string>();

    for (const { row, cells } of rows) {
      const errs: ImportRowError[] = [];
      const err = (key: string, message: string) => errs.push({ row, column: H[key], message });
      const get = (k: string) => (cells[k] ?? '').trim();

      const baseCode = get('baseCode').toUpperCase();
      if (!baseCode) err('baseCode', 'كود الصنف الأساسي مطلوب');
      else if (!/^[A-Z]{2,3}$/.test(baseCode))
        err('baseCode', 'الكود يجب أن يكون حرفين أو ثلاثة حروف إنجليزية');

      const baseName = cleanName(get('baseName'));
      if (!baseName || !isArabicName(baseName))
        err('baseName', 'اسم الصنف الأساسي بالعربي مطلوب ويجب أن يحتوي على حروف عربية');
      const baseNameEn = cleanName(get('baseNameEn'));
      if (!baseNameEn || !isEnglishName(baseNameEn))
        err('baseNameEn', 'الاسم الإنجليزي للصنف الأساسي مطلوب (حروف إنجليزية وأرقام فقط)');

      const category = get('category') ? findRef(categories, get('category')) : undefined;
      if (!get('category')) err('category', 'النوع مطلوب');
      else if (!category) err('category', 'النوع غير موجود. اختر من القائمة');

      const stock = get('stockUnit') ? findRef(units, get('stockUnit')) : undefined;
      if (!get('stockUnit')) err('stockUnit', 'وحدة المخزون مطلوبة');
      else if (!stock) err('stockUnit', 'وحدة المخزون غير موجودة. اختر من القائمة');

      const purchase = get('purchaseUnit') ? findRef(units, get('purchaseUnit')) : stock;
      if (get('purchaseUnit') && !purchase)
        err('purchaseUnit', 'وحدة الشراء غير موجودة. اختر من القائمة');

      const factor = get('factor') || '1';
      if (!DECIMAL_6.test(factor) || new Decimal(factor).lte(0))
        err('factor', 'المعامل يجب أن يكون رقمًا أكبر من صفر (6 خانات عشرية كحد أقصى)');
      else if (stock && purchase && stock.id === purchase.id && !new Decimal(factor).eq(1))
        err('factor', 'وحدة الشراء هي وحدة المخزون، فيجب أن يكون المعامل 1');

      const variant = cleanName(get('variant'));
      if (!variant || !isArabicName(variant))
        err('variant', 'اللون أو المقاس بالعربي مطلوب ويجب أن يحتوي على حروف عربية');
      const variantEn = cleanName(get('variantEn'));
      if (!variantEn || !isEnglishName(variantEn))
        err('variantEn', 'اللون أو المقاس بالإنجليزي مطلوب (حروف إنجليزية وأرقام فقط)');

      const minQty = get('minQty');
      if (minQty && !/^\d{1,11}(\.\d{1,3})?$/.test(minQty))
        err('minQty', 'الحد الأدنى يجب أن يكون رقمًا غير سالب');

      if (errs.length === 0) {
        const r: ItemImportRow = {
          row,
          baseCode,
          baseName,
          baseNameEn,
          categoryId: category!.id,
          stockUnitId: stock!.id,
          purchaseUnitId: purchase!.id,
          purchaseFactor: factor,
          origin: get('origin') || null,
          spec: get('spec') || null,
          variantNameAr: variant,
          variantNameEn: variantEn,
          minQty: minQty || null,
        };
        this.checkAgainstBase(r, baseByCode.get(baseCode), firstInFile.get(baseCode), err);
        const key = `${baseCode}|${normalizeSearch(variant)}`;
        if (variantsInFile.has(key))
          err('variant', 'اللون أو المقاس مكرر في نفس الصنف الأساسي داخل الملف');
        else if (baseByCode.get(baseCode)?.items.some((i) => same(i.variantNameAr, variant)))
          err('variant', 'اللون أو المقاس موجود بالفعل في هذا الصنف الأساسي');
        if (errs.length === 0) {
          variantsInFile.add(key);
          if (!firstInFile.has(baseCode)) firstInFile.set(baseCode, r);
          valid.push(r);
        }
      }
      errors.push(...errs);
    }
    return { valid, errors };
  }

  /** A base appears on many rows (one per variant): its fields must agree everywhere. */
  private checkAgainstBase(
    r: ItemImportRow,
    db:
      | {
          categoryId: string;
          stockUnitId: string;
          purchaseUnitId: string;
          purchaseFactor: { toString(): string };
        }
      | undefined,
    first: ItemImportRow | undefined,
    err: (key: string, message: string) => void,
  ) {
    const ref = db ?? first;
    if (!ref) return;
    const where = db ? 'الصنف الأساسي الموجود' : `الصف ${first!.row}`;
    const fac = 'purchaseFactor' in ref ? ref.purchaseFactor.toString() : '';
    if (ref.categoryId !== r.categoryId) err('category', `النوع لا يطابق ${where}`);
    if (ref.stockUnitId !== r.stockUnitId) err('stockUnit', `وحدة المخزون لا تطابق ${where}`);
    if (ref.purchaseUnitId !== r.purchaseUnitId)
      err('purchaseUnit', `وحدة الشراء لا تطابق ${where}`);
    if (!new Decimal(fac || '1').eq(r.purchaseFactor))
      err('factor', `معامل الشراء لا يطابق ${where}`);
  }

  async commit(rows: ItemImportRow[], userId: string | undefined) {
    const byBase = new Map<string, ItemImportRow[]>();
    for (const r of rows) byBase.set(r.baseCode, [...(byBase.get(r.baseCode) ?? []), r]);
    let basesCreated = 0;
    let itemsCreated = 0;

    for (const [code, list] of byBase) {
      const head = list[0];
      let base = await this.bases.findByCode(code);
      if (base) {
        await this.bases.lock(base.id);
        const bad = list.find(
          (r) =>
            base!.categoryId !== r.categoryId ||
            base!.stockUnitId !== r.stockUnitId ||
            base!.purchaseUnitId !== r.purchaseUnitId ||
            !new Decimal(base!.purchaseFactor.toString()).eq(r.purchaseFactor),
        );
        if (bad)
          throw new ImportCommitError({
            row: bad.row,
            column: H.baseCode,
            message: 'الصنف الأساسي تغيّر بعد الفحص ولم يعد يطابق بيانات الملف',
          });
      } else {
        base = await this.bases.create({
          code,
          nameAr: head.baseName,
          nameEn: head.baseNameEn,
          categoryId: head.categoryId,
          origin: head.origin,
          spec: head.spec,
          stockUnitId: head.stockUnitId,
          purchaseUnitId: head.purchaseUnitId,
          purchaseFactor: head.purchaseFactor,
          searchText: buildSearchText(head.baseName, head.baseNameEn, code),
          createdById: userId,
        });
        basesCreated++;
      }
      let n = maxVariantNumber(base.code, await this.items.findCodesInBase(base.id));
      const existing = await this.items.findVariantNamesInBase(base.id);
      for (const r of list) {
        if (existing.some((i) => same(i.variantNameAr, r.variantNameAr)))
          throw new ImportCommitError({
            row: r.row,
            column: H.variant,
            message: 'اللون أو المقاس موجود بالفعل في هذا الصنف الأساسي',
          });
        const itemCode = formatVariantCode(base.code, ++n);
        const item = await this.items.create({
          code: itemCode,
          baseId: base.id,
          variantNameAr: r.variantNameAr,
          variantNameEn: r.variantNameEn,
          searchText: buildSearchText(
            base.nameAr,
            base.nameEn,
            r.variantNameAr,
            r.variantNameEn,
            itemCode,
          ),
          createdById: userId,
        });
        existing.push({ variantNameAr: r.variantNameAr });
        itemsCreated++;
        if (r.minQty !== null) {
          await this.items.createMinLevel({
            itemId: item.id,
            warehouseId: null,
            minQty: r.minQty,
            createdById: userId,
          });
        }
      }
    }
    return { rows: rows.length, basesCreated, itemsCreated };
  }
}
