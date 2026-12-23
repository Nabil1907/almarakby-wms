import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { DECIMAL_3 } from '../catalog.dto';
import {
  ImportCommitError,
  type ImportColumn,
  type ImportRowError,
  type ImportUserCtx,
  type Importer,
  type RawRow,
} from '../../imports/import.types';
import { ItemRepository } from '../item.repository';
import { WarehouseRepository } from '../../structure/warehouse.repository';
import { LocationRepository } from '../../structure/location.repository';

export interface ItemWarehouseSettingsRow {
  row: number;
  itemId: string;
  itemCode: string;
  warehouseId: string;
  warehouseCode: string;
  factoryId: string;
  minQty: string | null;
  locationCodes: string[] | null;
}

const COLUMNS: ImportColumn[] = [
  {
    key: 'itemCode',
    header: 'كود الصنف',
    headerEn: 'Item code',
    required: true,
    hint: 'كود الصنف (المتغيّر)، مثل TW-01',
  },
  {
    key: 'warehouseCode',
    header: 'كود المخزن',
    headerEn: 'Warehouse code',
    required: true,
    hint: 'اختر من القائمة',
    list: 'warehouses',
  },
  {
    key: 'minQty',
    header: 'الحد الأدنى',
    headerEn: 'Minimum quantity',
    required: false,
    hint: 'رقم، بحد أقصى 3 أرقام عشرية. اتركه فارغًا لعدم التغيير',
  },
  {
    key: 'locationCodes',
    header: 'أماكن التخزين',
    headerEn: 'Locations',
    required: false,
    hint: 'أكواد الأماكن داخل هذا المخزن، مفصولة بفاصلة. اتركه فارغًا لعدم التغيير',
  },
];

/**
 * Sprint 4 fix 0.8: one row per item and warehouse. The minimum quantity needs `items.edit_min`
 * and the locations need `items.edit_location`, both scoped to the ROW'S warehouse - a row the
 * caller is not allowed to touch is reported as an error, never silently skipped.
 */
@Injectable()
export class ItemWarehouseSettingsImporter implements Importer<ItemWarehouseSettingsRow> {
  columns = COLUMNS;
  private header = (k: string) => COLUMNS.find((c) => c.key === k)!.header;

  constructor(
    private readonly items: ItemRepository,
    private readonly warehouses: WarehouseRepository,
    private readonly locations: LocationRepository,
  ) {}

  async validate(rows: RawRow[], userCtx?: ImportUserCtx) {
    const codes = {
      items: new Set(rows.map((r) => r.cells.itemCode.trim().toUpperCase()).filter(Boolean)),
      warehouses: new Set(
        rows.map((r) => r.cells.warehouseCode.trim().toUpperCase()).filter(Boolean),
      ),
    };
    const [items, warehouses] = await Promise.all([
      this.items.findByCodes([...codes.items]),
      this.warehouses.findByCodes([...codes.warehouses]),
    ]);
    const itemByCode = new Map(items.map((i) => [i.code, i]));
    const whByCode = new Map(warehouses.map((w) => [w.code, w]));
    const seen = new Set<string>();

    const valid: ItemWarehouseSettingsRow[] = [];
    const errors: ImportRowError[] = [];
    for (const { row, cells } of rows) {
      const errs: ImportRowError[] = [];
      const err = (key: string, message: string, messageEn?: string) =>
        errs.push({ row, column: this.header(key), message, messageEn });

      const itemCode = cells.itemCode.trim().toUpperCase();
      const item = itemByCode.get(itemCode);
      if (!itemCode) err('itemCode', 'كود الصنف مطلوب', 'Item code is required');
      else if (!item) err('itemCode', 'كود الصنف غير موجود', 'Item code not found');
      else if (!item.isActive) err('itemCode', 'الصنف موقوف', 'The item is inactive');

      const warehouseCode = cells.warehouseCode.trim().toUpperCase();
      const wh = whByCode.get(warehouseCode);
      if (!warehouseCode) err('warehouseCode', 'كود المخزن مطلوب', 'Warehouse code is required');
      else if (!wh) err('warehouseCode', 'كود المخزن غير موجود', 'Warehouse code not found');
      else if (!wh.isActive) err('warehouseCode', 'المخزن موقوف', 'The warehouse is inactive');

      let minQty: string | null = null;
      const minQtyText = (cells.minQty ?? '').trim();
      if (minQtyText) {
        if (!DECIMAL_3.test(minQtyText) || new Decimal(minQtyText).lt(0))
          err(
            'minQty',
            'الحد الأدنى يجب أن يكون رقمًا موجبًا بحد أقصى 3 أرقام عشرية',
            'Minimum quantity must be a non-negative number with at most 3 decimals',
          );
        else minQty = minQtyText;
      }

      let locationCodes: string[] | null = null;
      const locText = (cells.locationCodes ?? '').trim();
      if (locText)
        locationCodes = [
          ...new Set(
            locText
              .split(',')
              .map((c) => c.trim().toUpperCase())
              .filter(Boolean),
          ),
        ];

      if (item && wh) {
        const dupKey = `${item.id}:${wh.id}`;
        if (seen.has(dupKey))
          err(
            'warehouseCode',
            'نفس الصنف والمخزن مكرر في الملف',
            'Same item and warehouse repeated in the file',
          );
        else seen.add(dupKey);

        if (
          minQty !== null &&
          userCtx &&
          !(await userCtx.can('items.edit_min', { warehouseId: wh.id, factoryId: wh.factoryId }))
        )
          err(
            'minQty',
            'لا تملك صلاحية تعديل الحد الأدنى في هذا المخزن',
            "You don't have permission to edit the minimum in this warehouse",
          );
        if (
          locationCodes !== null &&
          userCtx &&
          !(await userCtx.can('items.edit_location', {
            warehouseId: wh.id,
            factoryId: wh.factoryId,
          }))
        )
          err(
            'locationCodes',
            'لا تملك صلاحية تعديل أماكن التخزين في هذا المخزن',
            "You don't have permission to edit locations in this warehouse",
          );

        if (locationCodes !== null && locationCodes.length) {
          const locs = await this.locations.findByCodes(wh.id, locationCodes);
          const found = new Map(locs.map((l) => [l.code, l]));
          for (const code of locationCodes) {
            const l = found.get(code);
            if (!l)
              err(
                'locationCodes',
                `المكان ${code} غير موجود في هذا المخزن`,
                `Location ${code} not found in this warehouse`,
              );
            else if (!l.isActive)
              err('locationCodes', `المكان ${code} موقوف`, `Location ${code} is inactive`);
          }
        }
      }

      if (!minQtyText && !locText)
        err(
          'minQty',
          'لازم الحد الأدنى أو أماكن التخزين على الأقل',
          'At least the minimum or the locations is required',
        );

      if (errs.length) errors.push(...errs);
      else
        valid.push({
          row,
          itemId: item!.id,
          itemCode: item!.code,
          warehouseId: wh!.id,
          warehouseCode: wh!.code,
          factoryId: wh!.factoryId,
          minQty,
          locationCodes,
        });
    }
    return { valid, errors };
  }

  async commit(
    rows: ItemWarehouseSettingsRow[],
    userId: string | undefined,
    userCtx?: ImportUserCtx,
  ) {
    let minLevelsSet = 0;
    let locationsSet = 0;
    for (const r of rows) {
      if (r.minQty !== null) {
        if (
          userCtx &&
          !(await userCtx.can('items.edit_min', {
            warehouseId: r.warehouseId,
            factoryId: r.factoryId,
          }))
        )
          throw new ImportCommitError({
            row: r.row,
            column: this.header('minQty'),
            message: 'الصلاحية تغيّرت قبل الحفظ',
            messageEn: 'Permission changed before commit',
          });
        await this.items.saveWarehouseMinLevel(r.itemId, r.warehouseId, r.minQty, userId);
        minLevelsSet++;
      }
      if (r.locationCodes !== null) {
        if (
          userCtx &&
          !(await userCtx.can('items.edit_location', {
            warehouseId: r.warehouseId,
            factoryId: r.factoryId,
          }))
        )
          throw new ImportCommitError({
            row: r.row,
            column: this.header('locationCodes'),
            message: 'الصلاحية تغيّرت قبل الحفظ',
            messageEn: 'Permission changed before commit',
          });
        const locs = await this.locations.findByCodes(r.warehouseId, r.locationCodes);
        if (locs.length !== r.locationCodes.length || locs.some((l) => !l.isActive))
          throw new ImportCommitError({
            row: r.row,
            column: this.header('locationCodes'),
            message: 'مكان لم يعد موجودًا أو أصبح موقوفًا',
            messageEn: 'A location no longer exists or is now inactive',
          });
        // Replaces this item's locations WITHIN this warehouse only; other warehouses are untouched.
        await this.items.removeLocationsInWarehouse(r.itemId, r.warehouseId);
        for (const l of locs) await this.items.addLocation(r.itemId, l.id);
        locationsSet++;
      }
    }
    return { rows: rows.length, minLevelsSet, locationsSet };
  }
}
