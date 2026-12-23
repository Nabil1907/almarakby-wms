import { Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import type { ImportType } from '@prisma/client';
import { badRequest, conflict, notFound } from '../../common/errors';
import { ENUM_LABELS } from '../../common/labels.ar';
import type { PermissionKey } from '../../common/permissions';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { ItemWarehouseSettingsImporter } from '../catalog/import/item-warehouse-settings-import';
import { ItemsImporter } from '../catalog/import/items-import';
import {
  CustomersImporter,
  SuppliersImporter,
  WorkshopsImporter,
} from '../parties/import/parties-import';
import { AccessService } from '../rbac/access.service';
import { PermissionService } from '../rbac/permission.service';
import { canSeeWarehouse, visibilityOfKeys } from '../structure/visibility';
import {
  ImportCommitError,
  MAX_IMPORT_ROWS,
  type ImportColumn,
  type ImportRowError,
  type ImportUserCtx,
  type Importer,
  type RawRow,
} from './import.types';
import { ImportJobRepository } from './import-job.repository';
import { CategoryRepository } from '../catalog/category.repository';
import { UnitRepository } from '../catalog/unit.repository';
import { CurrencyRepository } from '../settings/currency.repository';
import { WarehouseRepository } from '../structure/warehouse.repository';

const SHEET = 'البيانات';
const GUIDE = 'تعليمات';
const LISTS = 'القوائم';

const TYPE_LABELS: Record<ImportType, string> = {
  ITEMS: 'الأصناف',
  CUSTOMERS: 'العملاء',
  SUPPLIERS: 'الموردين',
  WORKSHOPS: 'الورش',
  ITEM_WAREHOUSE_SETTINGS: 'الحدود الدنيا وأماكن التخزين',
};
/** Besides `imports.run`, the key(s) for each type; ITEM_WAREHOUSE_SETTINGS also checks per row, per warehouse. */
export const IMPORT_PERMISSION: Record<ImportType, PermissionKey[]> = {
  ITEMS: ['items.manage'],
  CUSTOMERS: ['parties.manage'],
  SUPPLIERS: ['parties.manage'],
  WORKSHOPS: ['parties.manage'],
  ITEM_WAREHOUSE_SETTINGS: ['items.edit_min', 'items.edit_location'],
};

@Injectable()
export class ImportsService {
  private readonly importers: Record<ImportType, Importer<{ row: number }>>;

  constructor(
    private readonly tx: TransactionManager,
    private readonly jobs: ImportJobRepository,
    private readonly categories: CategoryRepository,
    private readonly units: UnitRepository,
    private readonly currencies: CurrencyRepository,
    private readonly warehouses: WarehouseRepository,
    private readonly audit: AuditService,
    private readonly access: AccessService,
    private readonly perms: PermissionService,
    private readonly ctx: RequestContext,
    items: ItemsImporter,
    customers: CustomersImporter,
    suppliers: SuppliersImporter,
    workshops: WorkshopsImporter,
    itemWarehouseSettings: ItemWarehouseSettingsImporter,
  ) {
    this.importers = {
      ITEMS: items,
      CUSTOMERS: customers,
      SUPPLIERS: suppliers,
      WORKSHOPS: workshops,
      ITEM_WAREHOUSE_SETTINGS: itemWarehouseSettings,
    } as never;
  }

  /** `items` → ITEMS, from the URL. */
  parseType(raw: string): ImportType {
    const t = raw.toUpperCase() as ImportType;
    if (!(t in TYPE_LABELS)) throw badRequest('BAD_IMPORT_TYPE', 'نوع الاستيراد غير معروف');
    return t;
  }

  private async requireImport(type: ImportType): Promise<void> {
    await this.access.require('imports.run');
    await this.access.requireAny(IMPORT_PERMISSION[type]);
  }

  private userCtx(): ImportUserCtx {
    return {
      userId: this.ctx.userId,
      can: (key, scope) => this.access.has(key as PermissionKey, scope),
    };
  }

  // ───────────────────────────── template ─────────────────────────────

  async template(type: ImportType): Promise<Buffer> {
    await this.requireImport(type);
    const columns = this.importers[type].columns;
    const wb = new ExcelJS.Workbook();

    const guide = wb.addWorksheet(GUIDE, { views: [{ rightToLeft: true }] });
    guide.columns = [{ width: 28 }, { width: 14 }, { width: 70 }];
    guide.addRow([`استيراد ${TYPE_LABELS[type]} من إكسل`]).font = { bold: true, size: 14 };
    guide.addRow([]);
    guide.addRow([
      '١. املأ البيانات في ورقة «البيانات» ابتداءً من الصف الثاني، ولا تغيّر عناوين الأعمدة.',
    ]);
    guide.addRow(['٢. الأعمدة المعلّمة «مطلوب» لا يجوز تركها فارغة.']);
    guide.addRow([`٣. الحد الأقصى ${MAX_IMPORT_ROWS} صف في الملف الواحد.`]);
    guide.addRow([
      '٤. ارفع الملف في شاشة الاستيراد، راجع الأخطاء، ثم اضغط «استيراد». لن يُكتب شيء قبل ذلك.',
    ]);
    guide.addRow([
      '٥. الأعمدة الإنجليزية مطلوبة للأصناف واختيارية للعملاء والموردين والورش. English names: letters, digits, spaces and - . , ( ) & / only.',
    ]);
    guide.addRow([]);
    const head = guide.addRow(['العمود', 'مطلوب؟', 'ملاحظة']);
    head.font = { bold: true };
    for (const c of columns)
      guide.addRow([
        `${c.header} / ${c.headerEn}`,
        c.required ? 'مطلوب / Required' : 'اختياري / Optional',
        c.hint,
      ]);

    const lists = await this.listValues(type);
    const data = wb.addWorksheet(SHEET, {
      views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }],
    });
    data.columns = columns.map((c) => ({
      header: c.header,
      key: c.key,
      width: Math.max(16, c.header.length + 6),
    }));
    data.getRow(1).font = { bold: true };
    data.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE9ECEF' } };

    const listSheet = wb.addWorksheet(LISTS, { state: 'hidden' });
    const listRange = new Map<string, string>();
    let col = 0;
    for (const [name, values] of Object.entries(lists)) {
      col++;
      values.forEach((v, i) => (listSheet.getCell(i + 1, col).value = v));
      const letter = listSheet.getColumn(col).letter;
      listRange.set(name, `'${LISTS}'!$${letter}$1:$${letter}$${Math.max(values.length, 1)}`);
    }
    columns.forEach((c, i) => {
      if (!c.list) return;
      for (let r = 2; r <= MAX_IMPORT_ROWS + 1; r++) {
        data.getCell(r, i + 1).dataValidation = {
          type: 'list',
          allowBlank: true,
          formulae: [listRange.get(c.list)!],
          showErrorMessage: true,
          errorTitle: 'قيمة غير مسموحة',
          error: 'اختر قيمة من القائمة',
        };
      }
    });
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  private async listValues(type: ImportType) {
    const [categories, units, currencies] = await Promise.all([
      this.categories.findAll('true'),
      this.units.findAll('true'),
      this.currencies.findAll(),
    ]);
    let warehouses: string[] = [];
    if (type === 'ITEM_WAREHOUSE_SETTINGS' && this.ctx.userId) {
      const snap = await this.perms.snapshot(this.ctx.userId);
      const vis = visibilityOfKeys(snap, IMPORT_PERMISSION.ITEM_WAREHOUSE_SETTINGS);
      const all = await this.warehouses.findActive();
      warehouses = all.filter((w) => canSeeWarehouse(vis, w)).map((w) => w.code);
    }
    return {
      categories: categories.map((c) => c.nameAr),
      units: units.map((u) => u.nameAr),
      customerTypes: Object.values(ENUM_LABELS.CustomerType) as string[],
      currencies: currencies.map((c) => c.code),
      warehouses,
    };
  }

  // ───────────────────────────── validate ─────────────────────────────

  async validate(type: ImportType, fileName: string, buffer: Buffer) {
    await this.requireImport(type);
    const importer = this.importers[type];
    const rows = await this.readRows(buffer, importer.columns);
    const { valid, errors } = await importer.validate(rows, this.userCtx());

    return this.tx.run(async () => {
      const job = await this.jobs.create({
        type,
        fileName,
        totalRows: rows.length,
        validRows: valid.length,
        errors,
        payload: valid,
        createdById: this.ctx.userId!,
      });
      await this.audit.record({
        action: IMPORT_PERMISSION[type][0],
        entityType: 'ImportJob',
        entityId: job.id,
        before: null,
        after: {
          type,
          fileName,
          status: 'VALIDATED',
          totalRows: rows.length,
          validRows: valid.length,
          errorCount: errors.length,
        },
      });
      return job;
    });
  }

  /** Reads the data sheet. Columns are found by their Arabic header, so their order does not matter. */
  private async readRows(buffer: Buffer, columns: ImportColumn[]): Promise<RawRow[]> {
    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
    } catch {
      throw badRequest('BAD_FILE', 'الملف ليس ملف إكسل (xlsx) صالحًا');
    }
    const ws = wb.getWorksheet(SHEET) ?? wb.worksheets[0];
    if (!ws) throw badRequest('BAD_FILE', 'الملف لا يحتوي على أوراق');
    const byHeader = new Map<string, number>();
    ws.getRow(1).eachCell((cell, n) => byHeader.set(cell.text.trim(), n));
    const missing = columns.filter((c) => c.required && !byHeader.has(c.header));
    if (missing.length)
      throw badRequest(
        'MISSING_COLUMNS',
        `أعمدة ناقصة في الملف: ${missing.map((c) => c.header).join('، ')}. حمّل القالب من جديد`,
        undefined,
        `Missing columns in the file: ${missing.map((c) => c.headerEn).join(', ')}. Download the template again`,
      );

    const rows: RawRow[] = [];
    for (let r = 2; r <= ws.rowCount; r++) {
      const cells: Record<string, string> = {};
      let any = false;
      for (const c of columns) {
        const n = byHeader.get(c.header);
        const text = n ? ws.getCell(r, n).text.trim() : '';
        cells[c.key] = text;
        if (text) any = true;
      }
      if (any) rows.push({ row: r, cells });
      if (rows.length > MAX_IMPORT_ROWS)
        throw badRequest(
          'TOO_MANY_ROWS',
          `الحد الأقصى ${MAX_IMPORT_ROWS} صف في الملف الواحد`,
          undefined,
          `The maximum is ${MAX_IMPORT_ROWS} rows per file`,
        );
    }
    if (rows.length === 0) throw badRequest('EMPTY_FILE', 'الملف لا يحتوي على بيانات');
    return rows;
  }

  // ───────────────────────────── commit ─────────────────────────────

  async commit(jobId: string) {
    const peek = await this.jobs.findType(jobId);
    if (!peek) throw notFound('عملية الاستيراد غير موجودة');
    await this.requireImport(peek.type);

    try {
      return await this.tx.run(async () => {
        // The job row is the lock: two commits of the same job cannot both run.
        const job = await this.jobs.lockForCommit(jobId);
        if (job.status !== 'VALIDATED')
          throw conflict(
            'ALREADY_PROCESSED',
            'تم استيراد هذا الملف من قبل أو فشل. ارفع الملف من جديد',
          );
        const rows = job.payload as unknown as { row: number }[];
        if (rows.length === 0)
          throw badRequest('NOTHING_TO_IMPORT', 'لا توجد صفوف صالحة للاستيراد');
        const summary = await this.importers[job.type].commit(
          rows,
          this.ctx.userId,
          this.userCtx(),
        );
        const after = await this.jobs.markCommitted(jobId);
        await this.audit.record({
          action: IMPORT_PERMISSION[job.type][0],
          entityType: 'ImportJob',
          entityId: jobId,
          before: { status: 'VALIDATED' },
          after: { status: 'COMMITTED', type: job.type, fileName: job.fileName, ...summary },
        });
        return { ...after, summary };
      });
    } catch (e) {
      // Everything rolled back. Remember why, outside the failed transaction.
      const detail: ImportRowError[] =
        e instanceof ImportCommitError
          ? [e.detail]
          : [{ row: 0, column: '', message: 'تعذر الاستيراد. لم يُكتب شيء' }];
      if (!(e instanceof Error && 'getStatus' in e)) {
        await this.jobs.markFailed(jobId, detail).catch(() => undefined);
      }
      if (e instanceof ImportCommitError)
        throw conflict(
          'IMPORT_COMMIT_FAILED',
          `${e.detail.message} (الصف ${e.detail.row}، العمود «${e.detail.column}»). لم يُكتب شيء`,
          e.detail,
          `${e.detail.messageEn ?? 'A row no longer fits'} (row ${e.detail.row}, column "${e.detail.column}"). Nothing was written`,
        );
      throw e;
    }
  }

  // ───────────────────────────── history ─────────────────────────────

  async list() {
    await this.access.require('imports.run');
    const types = (Object.keys(IMPORT_PERMISSION) as ImportType[]).filter(() => true);
    const allowed: ImportType[] = [];
    for (const t of types) {
      for (const key of IMPORT_PERMISSION[t]) {
        if (await this.access.has(key)) {
          allowed.push(t);
          break;
        }
      }
    }
    return this.jobs.findRecent(allowed);
  }
}
