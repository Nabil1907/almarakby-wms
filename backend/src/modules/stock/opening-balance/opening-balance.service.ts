import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import Decimal from 'decimal.js';
import ExcelJS from 'exceljs';
import { categoryClass, WAREHOUSE_KINDS_FOR_CLASS } from '../../../common/enums';
import { badRequest, conflict, notFound } from '../../../common/errors';
import { resolveRollLength } from '../../../common/roll-length';
import { RequestContext } from '../../../common/request-context';
import { TransactionManager } from '../../../prisma/transaction-manager';
import { AuditService } from '../../audit/audit.service';
import { NumberingService, cairoYear } from '../../documents/numbering/numbering.service';
import { AccessService } from '../../rbac/access.service';
import { PermissionService } from '../../rbac/permission.service';
import { StockEngine } from '../stock.engine';
import { DraftLineDto, make } from '../stock-read.dto';
import {
  D,
  docNoOf,
  itemInclude,
  itemRef,
  loadScope,
  money,
  qty3,
  warehouseRef,
} from '../stock-view';
import {
  ROLL_COLUMNS,
  ROLL_SHEET,
  QTY_COLUMNS,
  QTY_SHEET,
  headerText,
  parseDecimal,
  parseOpeningBalanceFile,
  type ObRow,
} from './opening-balance.parser';

const PREPARE = 'stock.opening_balance' as const;
const POST = 'stock.opening_balance.post' as const;

export interface ObError {
  sheet: string;
  row: number;
  column: string;
  columnAr: string;
  columnEn: string;
  messageAr: string;
  messageEn: string;
}

const lineInclude = {
  item: { include: itemInclude },
  location: true,
  rolls: {
    include: { location: true, roll: { select: { id: true, code: true } } },
    orderBy: { createdAt: 'asc' },
  },
} as const;
type LineWithAll = Prisma.DocumentLineGetPayload<{ include: typeof lineInclude }>;

/**
 * Opening balances: one DRAFT OPENING_BALANCE document per warehouse, filled by Excel uploads and posted
 * once through the stock engine. A draft keeps a temporary negative number; posting takes the real one.
 */
@Injectable()
export class OpeningBalanceService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly audit: AuditService,
    private readonly access: AccessService,
    private readonly perms: PermissionService,
    private readonly numbering: NumberingService,
    private readonly engine: StockEngine,
    private readonly ctx: RequestContext,
  ) {}

  private async warehouse(id: string) {
    const w = await this.tx.client.warehouse.findUnique({
      where: { id },
      include: { factory: true },
    });
    if (!w) throw notFound('المخزن غير موجود', 'Warehouse not found');
    return w;
  }

  private assertNotCustomerMaterial(w: { kind: string }) {
    if (w.kind === 'CUSTOMER_MATERIAL')
      throw badRequest(
        'OPENING_NOT_FOR_CUSTOMER_MATERIAL',
        'الرصيد الافتتاحي لا يخص مخزن خامات العملاء، فخامة كل عميل تدخل باستلام باسمه',
        undefined,
        'Opening balances do not apply to a customer-material warehouse; each customer’s material comes in through a receipt in their name',
      );
  }

  // ───────────────────────────── template ─────────────────────────────

  async template(warehouseId: string): Promise<Buffer> {
    const w = await this.warehouse(warehouseId);
    await this.access.require(PREPARE, { warehouseId, factoryId: w.factoryId });
    this.assertNotCustomerMaterial(w);
    const [items, locations] = await Promise.all([
      this.tx.client.item.findMany({
        where: { isActive: true, base: { isActive: true } },
        include: itemInclude,
        orderBy: { code: 'asc' },
      }),
      this.tx.client.location.findMany({
        where: { warehouseId, isActive: true },
        orderBy: { code: 'asc' },
      }),
    ]);
    const fits = items.filter((i) =>
      (
        WAREHOUSE_KINDS_FOR_CLASS[
          categoryClass(i.base.category.code, i.base.category.trackingMode)
        ] as readonly string[]
      ).includes(w.kind),
    );
    const wb = new ExcelJS.Workbook();
    const guide = wb.addWorksheet('Instructions', { views: [{ rightToLeft: true }] });
    guide.columns = [{ width: 100 }];
    for (const line of [
      `الرصيد الافتتاحي / Opening balance: ${w.nameAr} / ${w.nameEn} (${w.code})`,
      '',
      'ورقة Rolls: صف لكل توب (الطول بوحدة المخزون). ورقة Quantities: صف لكل صنف كمّي (الكمية بوحدة المخزون).',
      'Sheet Rolls: one row per roll (length in the stock unit). Sheet Quantities: one row per quantity item (quantity in the stock unit).',
      'لا تغيّر عناوين الأعمدة. كود المكان اختياري ويجب أن يتبع هذا المخزن. / Keep the column headers. The location code is optional and must belong to this warehouse.',
      'في ورقة Rolls: اكتب الطول أو الوزن (كجم)، وليس الاثنين معًا. الوزن يُحوَّل لطول عن طريق معامل تصميم الصنف. / In the Rolls sheet: enter either the length or the weight (kg), not both. Weight is converted to length via the item’s design factor.',
      'عمود الملكية (اختياري) في ورقة Rolls: اكتب "غير معروف" للقماش القديم اللي لسه ملكيته مش معروفة؛ سيبه فاضي لو القماش ملك الشركة. / Owner column (optional) in the Rolls sheet: write "unknown" for old fabric whose owner isn’t known yet; leave it blank for company-owned fabric.',
      'لن يتغير الرصيد قبل أن يعتمد المالك المسودة. / Stock does not change until the owner posts the draft.',
    ])
      guide.addRow([line]);
    guide.getRow(1).font = { bold: true, size: 13 };

    const lists = wb.addWorksheet('Lists', { state: 'hidden' });
    locations.forEach((l, i) => (lists.getCell(i + 1, 1).value = l.code));
    const range = `'Lists'!$A$1:$A$${Math.max(locations.length, 1)}`;
    const build = (name: string, cols: typeof ROLL_COLUMNS) => {
      const ws = wb.addWorksheet(name, {
        views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }],
      });
      ws.columns = cols.map((c) => ({
        header: headerText(c),
        key: c.key,
        width: Math.max(18, headerText(c).length + 4),
      }));
      ws.getRow(1).font = { bold: true };
      ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE9ECEF' } };
      const li = cols.findIndex((c) => c.key === 'location') + 1;
      for (let r = 2; r <= 2001; r++)
        ws.getCell(r, li).dataValidation = {
          type: 'list',
          allowBlank: true,
          formulae: [range],
          showErrorMessage: true,
          error: 'Pick a location code of this warehouse',
        };
      return ws;
    };
    build(ROLL_SHEET, ROLL_COLUMNS);
    build(QTY_SHEET, QTY_COLUMNS);
    const catalog = wb.addWorksheet('Items', { views: [{ rightToLeft: true }] });
    catalog.columns = [
      { header: 'كود الصنف / Item code', width: 16 },
      { header: 'الاسم / Name', width: 44 },
      { header: 'التتبع / Tracking', width: 14 },
      { header: 'الوحدة / Unit', width: 10 },
    ];
    catalog.getRow(1).font = { bold: true };
    for (const i of fits)
      catalog.addRow([
        i.code,
        `${i.base.nameAr} ${i.variantNameAr} / ${i.base.nameEn} ${i.variantNameEn}`,
        i.base.category.trackingMode === 'ROLL' ? 'Rolls' : 'Quantities',
        i.base.stockUnit.code,
      ]);
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  // ───────────────────────────── upload ─────────────────────────────

  private mkErr(r: ObRow, colKey: string, ar: string, en: string): ObError {
    const col = (r.sheet === ROLL_SHEET ? ROLL_COLUMNS : QTY_COLUMNS).find(
      (c) => c.key === colKey,
    )!;
    return {
      sheet: r.sheet,
      row: r.row,
      column: headerText(col),
      columnAr: col.ar,
      columnEn: col.en,
      messageAr: ar,
      messageEn: en,
    };
  }

  /**
   * All-or-nothing per upload: a file with any error is rejected whole (200, `accepted: false`, the errors by
   * sheet/row/column in both languages) and nothing is stored. A clean file is appended to the warehouse's draft.
   */
  async upload(warehouseId: string, buffer: Buffer) {
    const w = await this.warehouse(warehouseId);
    await this.access.require(PREPARE, { warehouseId, factoryId: w.factoryId });
    this.assertNotCustomerMaterial(w);
    const rows = await parseOpeningBalanceFile(buffer);

    return this.tx.run(async () => {
      const draft = await this.findDraft(warehouseId);
      const existing = draft
        ? await this.tx.client.documentLine.findMany({
            where: { documentId: draft.id },
            include: lineInclude,
          })
        : [];
      const { errors, ok } = await this.validate(w, rows, existing);
      if (errors.length) return { accepted: false as const, totalRows: rows.length, errors };

      const doc = draft ?? (await this.createDraft(w));
      const before = await this.summaryOf(doc.id);
      let lineNo = existing.reduce((m, l) => Math.max(m, l.lineNo), 0);
      const rollLine = new Map(
        existing
          .filter((l) => l.rolls.length > 0 || l.item.base.category.trackingMode === 'ROLL')
          .map((l) => [l.itemId, l]),
      );
      for (const r of ok.rolls) {
        let line = rollLine.get(r.item.id);
        if (!line) {
          line = (await this.tx.client.documentLine.create({
            data: { documentId: doc.id, lineNo: ++lineNo, itemId: r.item.id, qtyActual: '0' },
            include: lineInclude,
          })) as LineWithAll;
          rollLine.set(r.item.id, line);
        }
        await this.tx.client.documentLineRoll.create({
          data: {
            lineId: line.id,
            lot: r.lot,
            actualLength: r.length,
            weightKg: r.weightKg,
            ownerUnknown: r.ownerUnknown,
            locationId: r.locationId,
          },
        });
      }
      for (const q of ok.qtys) {
        await this.tx.client.documentLine.create({
          data: {
            documentId: doc.id,
            lineNo: ++lineNo,
            itemId: q.item.id,
            qtyActual: q.qty,
            locationId: q.locationId,
            unitCostEgp: q.cost,
          },
        });
      }
      for (const line of rollLine.values()) await this.refreshLineTotal(line.id);
      const after = await this.summaryOf(doc.id);
      await this.audit.record({
        action: PREPARE,
        entityType: 'Document',
        entityId: doc.id,
        factoryId: w.factoryId,
        before: draft ? { totals: before } : null,
        after: { warehouseId, status: 'DRAFT', totals: after, rowsAdded: rows.length },
      });
      return {
        accepted: true as const,
        totalRows: rows.length,
        rowsAdded: rows.length,
        draft: await this.detail(doc.id),
      };
    });
  }

  private async validate(w: { id: string; kind: string }, rows: ObRow[], existing: LineWithAll[]) {
    const [items, locations] = await Promise.all([
      this.tx.client.item.findMany({
        include: { ...itemInclude, design: { select: { metersPerKg: true } } },
      }),
      this.tx.client.location.findMany({ where: { warehouseId: w.id } }),
    ]);
    const itemByCode = new Map(items.map((i) => [i.code.toUpperCase(), i]));
    const locByCode = new Map(locations.map((l) => [l.code.toUpperCase(), l]));
    const errors: ObError[] = [];
    const rollKeys = new Map<string, string>();
    const qtyKeys = new Map<string, string>();
    const keyOfRoll = (itemId: string, lot: string, len: string, loc: string) =>
      `${itemId}|${lot.toLowerCase()}|${new Decimal(len).toFixed(3)}|${loc}`;
    for (const l of existing)
      for (const r of l.rolls)
        rollKeys.set(
          keyOfRoll(l.itemId, r.lot ?? '', r.actualLength!.toString(), r.locationId ?? ''),
          'draft',
        );
    for (const l of existing)
      if (l.item.base.category.trackingMode === 'QUANTITY')
        qtyKeys.set(`${l.itemId}|${l.locationId ?? ''}`, 'draft');

    const ok = {
      rolls: [] as {
        item: (typeof items)[number];
        lot: string | null;
        length: string;
        weightKg: string | null;
        ownerUnknown: boolean;
        locationId: string | null;
      }[],
      qtys: [] as {
        item: (typeof items)[number];
        qty: string;
        locationId: string | null;
        cost: string | null;
      }[],
    };
    for (const r of rows) {
      const mark = errors.length;
      const e = (key: string, ar: string, en: string) => errors.push(this.mkErr(r, key, ar, en));
      const code = r.cells.item.trim().toUpperCase();
      const item = code ? itemByCode.get(code) : undefined;
      const wantsRoll = r.sheet === ROLL_SHEET;
      if (!code) e('item', 'كود الصنف مطلوب', 'The item code is required');
      else if (!item) e('item', `الصنف ${code} غير موجود`, `Item ${code} does not exist`);
      else if (!item.isActive || !item.base.isActive)
        e('item', `الصنف ${code} موقوف`, `Item ${code} is inactive`);
      else if ((item.base.category.trackingMode === 'ROLL') !== wantsRoll)
        e(
          'item',
          wantsRoll
            ? `الصنف ${code} يُتتبع بالكمية، ضعه في ورقة ${QTY_SHEET}`
            : `الصنف ${code} يُتتبع بالأتواب، ضعه في ورقة ${ROLL_SHEET}`,
          wantsRoll
            ? `Item ${code} is tracked by quantity: put it in the ${QTY_SHEET} sheet`
            : `Item ${code} is tracked by roll: put it in the ${ROLL_SHEET} sheet`,
        );
      else if (
        !(
          WAREHOUSE_KINDS_FOR_CLASS[
            categoryClass(item.base.category.code, item.base.category.trackingMode)
          ] as readonly string[]
        ).includes(w.kind)
      )
        e(
          'item',
          `الصنف ${code} لا يناسب نوع هذا المخزن`,
          `Item ${code} does not fit this warehouse kind`,
        );

      let locationId: string | null = null;
      const locCode = r.cells.location.trim().toUpperCase();
      if (locCode) {
        const loc = locByCode.get(locCode);
        if (!loc)
          e(
            'location',
            `المكان ${locCode} لا يتبع هذا المخزن`,
            `Location ${locCode} does not belong to this warehouse`,
          );
        else if (!loc.isActive)
          e('location', `المكان ${locCode} موقوف`, `Location ${locCode} is inactive`);
        else locationId = loc.id;
      }

      if (wantsRoll) {
        const ownerText = r.cells.owner?.trim().toLowerCase() ?? '';
        const ownerUnknown = ['unknown', 'غير معروف', 'غير معروفة', '?'].includes(ownerText);
        const weight = r.cells.weight ? parseDecimal(r.cells.weight, 3) : null;
        if (r.cells.weight && (!weight || new Decimal(weight).lte(0)))
          e(
            'weight',
            'الوزن يجب أن يكون رقمًا أكبر من صفر (3 خانات عشرية كحد أقصى)',
            'The weight must be a number above zero (3 decimals at most)',
          );
        let len: string | null = null;
        if (r.cells.length) {
          len = parseDecimal(r.cells.length, 3);
          if (!len || new Decimal(len).lte(0))
            e(
              'length',
              'الطول يجب أن يكون رقمًا أكبر من صفر (3 خانات عشرية كحد أقصى)',
              'The length must be a number above zero (3 decimals at most)',
            );
        }
        let resolvedWeight: string | null = null;
        if (errors.length === mark) {
          if (!len && !weight)
            e(
              'length',
              'أدخل الطول المقاس أو الوزن (كجم)',
              'Enter the measured length or the weight (kg)',
            );
          else if (weight) {
            try {
              const resolved = resolveRollLength(
                { weightKg: weight },
                item?.design?.metersPerKg ?? null,
              );
              len = resolved.actualLength;
              resolvedWeight = resolved.weightKg;
            } catch {
              e(
                'weight',
                'لا يوجد معامل تحويل (متر لكل كجم) لتصميم هذا الصنف، لا يمكن الاستلام بالوزن',
                "This item's design has no meters-per-kg factor set, so it can't be received by weight",
              );
            }
          }
        }
        if (errors.length === mark && item && len) {
          const key = keyOfRoll(item.id, r.cells.lot, len, locationId ?? '');
          const dup = rollKeys.get(key);
          if (dup)
            e(
              'item',
              dup === 'draft'
                ? 'نفس التوب موجود بالفعل في المسودة (نفس الصنف واللوط والطول والمكان)'
                : `صف مكرر لنفس التوب (نفس الصنف واللوط والطول والمكان) كالصف ${dup}`,
              dup === 'draft'
                ? 'The same roll is already in the draft (same item, lot, length and location)'
                : `Duplicate roll row (same item, lot, length and location) as row ${dup}`,
            );
          else {
            rollKeys.set(key, String(r.row));
            ok.rolls.push({
              item: item!,
              lot: r.cells.lot.trim() || null,
              length: len,
              weightKg: resolvedWeight,
              ownerUnknown,
              locationId,
            });
          }
        }
      } else {
        const qty = r.cells.qty ? parseDecimal(r.cells.qty, 3) : null;
        if (!r.cells.qty) e('qty', 'الكمية مطلوبة', 'The quantity is required');
        else if (!qty || new Decimal(qty).lte(0))
          e(
            'qty',
            'الكمية يجب أن تكون رقمًا أكبر من صفر (3 خانات عشرية كحد أقصى)',
            'The quantity must be a number above zero (3 decimals at most)',
          );
        let cost: string | null = null;
        if (r.cells.cost) {
          cost = parseDecimal(r.cells.cost, 2);
          if (!cost)
            e(
              'cost',
              'التكلفة يجب أن تكون رقمًا (خانتان عشريتان كحد أقصى)',
              'The cost must be a number (2 decimals at most)',
            );
        }
        if (errors.length === mark && item && qty) {
          const key = `${item.id}|${locationId ?? ''}`;
          const dup = qtyKeys.get(key);
          if (dup)
            e(
              'item',
              dup === 'draft'
                ? 'الصنف بهذا المكان موجود بالفعل في المسودة، احذف سطره أولًا'
                : `الصنف بنفس المكان مكرر مع الصف ${dup}، اجمع الكميتين في صف واحد`,
              dup === 'draft'
                ? 'This item at this location is already in the draft; delete its line first'
                : `This item at the same location is repeated (row ${dup}); merge the quantities into one row`,
            );
          else {
            qtyKeys.set(key, String(r.row));
            ok.qtys.push({ item: item!, qty, locationId, cost });
          }
        }
      }
    }
    return { errors: errors.sort((a, b) => a.sheet.localeCompare(b.sheet) || a.row - b.row), ok };
  }

  // ───────────────────────────── draft ─────────────────────────────

  private findDraft(warehouseId: string) {
    return this.tx.client.document.findFirst({
      where: { type: 'OPENING_BALANCE', warehouseId, status: 'DRAFT' },
    });
  }

  private async createDraft(w: { id: string; factoryId: string }) {
    const [{ n }] = await this.tx.client.$queryRaw<
      { n: bigint }[]
    >`SELECT nextval('draft_doc_seq') AS n`;
    return this.tx.client.document.create({
      data: {
        type: 'OPENING_BALANCE',
        factoryId: w.factoryId,
        year: cairoYear(new Date()),
        number: -Number(n),
        status: 'DRAFT',
        warehouseId: w.id,
        createdById: this.ctx.userId!,
      },
    });
  }

  private async refreshLineTotal(lineId: string) {
    const agg = await this.tx.client.documentLineRoll.aggregate({
      where: { lineId },
      _sum: { actualLength: true },
    });
    await this.tx.client.documentLine.update({
      where: { id: lineId },
      data: { qtyActual: D(agg._sum.actualLength).toFixed(3) },
    });
  }

  private async summaryOf(documentId: string) {
    const lines = await this.tx.client.documentLine.findMany({
      where: { documentId },
      include: { rolls: true, item: { include: itemInclude } },
    });
    let rolls = 0;
    let totalLength = new Decimal(0);
    let totalQty = new Decimal(0);
    for (const l of lines) {
      if (l.item.base.category.trackingMode === 'ROLL') {
        rolls += l.rolls.length;
        totalLength = totalLength.plus(
          l.rolls.reduce((a, r) => a.plus(D(r.actualLength)), new Decimal(0)),
        );
      } else totalQty = totalQty.plus(D(l.qtyActual));
    }
    return {
      items: new Set(lines.map((l) => l.itemId)).size,
      lines: lines.length,
      rolls,
      totalLength: qty3(totalLength),
      totalQty: qty3(totalQty),
    };
  }

  private async readable(documentId: string) {
    const doc = await this.tx.client.document.findUnique({
      where: { id: documentId },
      include: { warehouse: true, factory: true },
    });
    if (!doc || doc.type !== 'OPENING_BALANCE' || !doc.warehouse)
      throw notFound('الرصيد الافتتاحي غير موجود', 'Opening balance not found');
    await this.access.requireAny([PREPARE, POST], {
      warehouseId: doc.warehouseId,
      factoryId: doc.factoryId,
    });
    return doc;
  }

  async get(documentId: string) {
    await this.readable(documentId);
    return this.detail(documentId);
  }

  /** Drafts and posted opening balances of the warehouses the caller can prepare or post for. */
  async list(warehouseId?: string) {
    const sc = await loadScope(this.tx.client, this.perms, this.ctx.userId!, [PREPARE, POST]);
    if (warehouseId && !sc.byId.has(warehouseId)) {
      const w = await this.warehouse(warehouseId);
      await this.access.requireAny([PREPARE, POST], { warehouseId, factoryId: w.factoryId });
    }
    const ids = warehouseId ? [warehouseId] : sc.visible.map((w) => w.id);
    const docs = await this.tx.client.document.findMany({
      where: { type: 'OPENING_BALANCE', warehouseId: { in: ids } },
      include: { factory: true },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return Promise.all(
      docs.map(async (d) => ({
        id: d.id,
        status: d.status,
        docNo: docNoOf(d),
        warehouse: warehouseRef(sc.byId.get(d.warehouseId!)!),
        createdAt: d.createdAt,
        postedAt: d.postedAt,
        totals: await this.summaryOf(d.id),
      })),
    );
  }

  private async detail(documentId: string) {
    const doc = await this.tx.client.document.findUniqueOrThrow({
      where: { id: documentId },
      include: { factory: true, warehouse: true },
    });
    const lines = await this.tx.client.documentLine.findMany({
      where: { documentId },
      include: lineInclude,
      orderBy: { lineNo: 'asc' },
    });
    const wh = doc.warehouse!;
    const loc = (l: { id: string; code: string; nameAr: string; nameEn: string } | null) =>
      l ? { id: l.id, code: l.code, nameAr: l.nameAr, nameEn: l.nameEn } : null;
    const dtoLines = lines.map((l) => {
      const isRoll = l.item.base.category.trackingMode === 'ROLL';
      return make(DraftLineDto, {
        id: l.id,
        lineNo: l.lineNo,
        warehouseId: wh.id,
        item: itemRef(l.item),
        kind: isRoll ? 'ROLL' : 'QUANTITY',
        location: loc(l.location),
        ...(isRoll
          ? {
              rollCount: l.rolls.length,
              totalLength: qty3(
                l.rolls.reduce((a, r) => a.plus(D(r.actualLength)), new Decimal(0)),
              ),
              rolls: l.rolls.map((r) => ({
                id: r.id,
                lot: r.lot,
                actualLength: qty3(r.actualLength!),
                weightKg: r.weightKg ? qty3(r.weightKg) : null,
                fromWeight: !!r.weightKg,
                ownerUnknown: r.ownerUnknown,
                location: loc(r.location),
                rollId: r.roll?.id ?? null,
                rollCode: r.roll?.code ?? null,
              })),
            }
          : {
              qty: qty3(l.qtyActual!),
              unitCostEgp: l.unitCostEgp ? money(D(l.unitCostEgp)) : null,
            }),
      });
    });
    const perItem = new Map<
      string,
      { item: ReturnType<typeof itemRef>; rolls: number; totalLength: Decimal; qty: Decimal }
    >();
    for (const l of lines) {
      const e = perItem.get(l.itemId) ?? {
        item: itemRef(l.item),
        rolls: 0,
        totalLength: new Decimal(0),
        qty: new Decimal(0),
      };
      if (l.item.base.category.trackingMode === 'ROLL') {
        e.rolls += l.rolls.length;
        e.totalLength = e.totalLength.plus(
          l.rolls.reduce((a, r) => a.plus(D(r.actualLength)), new Decimal(0)),
        );
      } else e.qty = e.qty.plus(D(l.qtyActual));
      perItem.set(l.itemId, e);
    }
    return {
      id: doc.id,
      status: doc.status,
      docNo: docNoOf(doc),
      warehouse: {
        ...warehouseRef({ ...wh, factory: doc.factory, liveFrom: wh.liveFrom } as never),
        liveFrom: wh.liveFrom,
      },
      createdAt: doc.createdAt,
      postedAt: doc.postedAt,
      totals: await this.summaryOf(documentId),
      byItem: [...perItem.values()].map((e) => ({
        item: e.item,
        rolls: e.rolls,
        totalLength: qty3(e.totalLength),
        qty: qty3(e.qty),
      })),
      lines: dtoLines,
    };
  }

  // ───────────────────────────── delete lines ─────────────────────────────

  private async editableDraft(documentId: string) {
    const doc = await this.readable(documentId);
    await this.access.require(PREPARE, { warehouseId: doc.warehouseId!, factoryId: doc.factoryId });
    if (doc.status !== 'DRAFT')
      throw conflict(
        'OPENING_LOCKED',
        'الرصيد الافتتاحي اتعتمد واتقفل، والتصحيح يتم بالجرد أو بعكس المستند',
        undefined,
        'This opening balance is posted and locked; correct it with a count or a reversal',
      );
    return doc;
  }

  /** Removes a whole item line (all its roll rows). Drafts are the one place where rows are really deleted. */
  async deleteLine(documentId: string, lineId: string) {
    const doc = await this.editableDraft(documentId);
    return this.tx.run(async () => {
      const line = await this.tx.client.documentLine.findFirst({
        where: { id: lineId, documentId },
        include: lineInclude,
      });
      if (!line) throw notFound('السطر غير موجود', 'Line not found');
      const before = await this.summaryOf(documentId);
      await this.tx.client.documentLineRoll.deleteMany({ where: { lineId } });
      await this.tx.client.documentLine.delete({ where: { id: lineId } });
      await this.audit.record({
        action: PREPARE,
        entityType: 'Document',
        entityId: documentId,
        factoryId: doc.factoryId,
        before: { totals: before, removedItem: line.item.code },
        after: { totals: await this.summaryOf(documentId) },
      });
      return this.detail(documentId);
    });
  }

  async deleteRoll(documentId: string, lineId: string, rollRowId: string) {
    const doc = await this.editableDraft(documentId);
    return this.tx.run(async () => {
      const row = await this.tx.client.documentLineRoll.findFirst({
        where: { id: rollRowId, lineId, line: { documentId } },
        include: { line: { include: { item: true } } },
      });
      if (!row) throw notFound('الصف غير موجود', 'Row not found');
      const before = await this.summaryOf(documentId);
      await this.tx.client.documentLineRoll.delete({ where: { id: rollRowId } });
      if ((await this.tx.client.documentLineRoll.count({ where: { lineId } })) === 0)
        await this.tx.client.documentLine.delete({ where: { id: lineId } });
      else await this.refreshLineTotal(lineId);
      await this.audit.record({
        action: PREPARE,
        entityType: 'Document',
        entityId: documentId,
        factoryId: doc.factoryId,
        before: {
          totals: before,
          removedRoll: { item: row.line.item.code, lot: row.lot, length: qty3(row.actualLength!) },
        },
        after: { totals: await this.summaryOf(documentId) },
      });
      return this.detail(documentId);
    });
  }

  // ───────────────────────────── post ─────────────────────────────

  /**
   * One transaction: lock the draft, take the number, call the engine for every line (items in id order, so two
   * documents never lock in opposite orders), mark the document POSTED, audit.
   */
  async post(documentId: string) {
    const doc0 = await this.readable(documentId);
    await this.access.require(POST, { warehouseId: doc0.warehouseId!, factoryId: doc0.factoryId });
    return this.tx.run(async () => {
      await this.tx.client
        .$queryRaw`SELECT id FROM documents WHERE id = ${documentId}::uuid FOR UPDATE`;
      const doc = await this.tx.client.document.findUniqueOrThrow({
        where: { id: documentId },
        include: { warehouse: true, factory: true },
      });
      if (doc.status !== 'DRAFT')
        throw conflict(
          'OPENING_LOCKED',
          'الرصيد الافتتاحي اتعتمد قبل كده',
          undefined,
          'This opening balance was already posted',
        );
      const wh = doc.warehouse!;
      const now = new Date();
      if (wh.liveFrom && wh.liveFrom <= now)
        throw conflict(
          'OPENING_AFTER_LIVE',
          `المخزن ${wh.nameAr} بدأ التشغيل، ولا يمكن ترحيل رصيد افتتاحي بعد ذلك`,
          { liveFrom: wh.liveFrom },
          `Warehouse ${wh.nameEn} is live; an opening balance cannot post any more`,
        );
      const lines = await this.tx.client.documentLine.findMany({
        where: { documentId },
        include: lineInclude,
      });
      if (lines.length === 0)
        throw badRequest(
          'OPENING_EMPTY',
          'المسودة فاضية، ارفع ملف أولًا',
          undefined,
          'The draft is empty; upload a file first',
        );

      const { number, year } = await this.numbering.next(doc.factoryId, 'OPENING_BALANCE', now);
      await this.tx.client.document.update({ where: { id: documentId }, data: { number, year } });

      const totals = await this.summaryOf(documentId);
      for (const line of [...lines].sort(
        (a, b) => a.itemId.localeCompare(b.itemId) || a.lineNo - b.lineNo,
      )) {
        if (line.item.base.category.trackingMode === 'ROLL') {
          const rows = line.rolls;
          const created = await this.engine.receiveRolls({
            documentId,
            lineId: line.id,
            warehouseId: wh.id,
            itemId: line.itemId,
            rolls: rows.map((r) => ({
              lot: r.lot,
              actualLength: r.actualLength!.toString(),
              locationId: r.locationId,
              unitCostEgp: r.unitCostEgp?.toString() ?? null,
            })),
          });
          for (const [i, roll] of created.entries()) {
            await this.tx.client.documentLineRoll.update({
              where: { id: rows[i].id },
              data: { rollId: roll.id },
            });
            if (rows[i].ownerUnknown)
              await this.tx.client.roll.update({
                where: { id: roll.id },
                data: { ownerUnknown: true },
              });
          }
        } else {
          await this.engine.receiveQty({
            documentId,
            lineId: line.id,
            warehouseId: wh.id,
            itemId: line.itemId,
            qty: line.qtyActual!.toString(),
            unitCostEgp: line.unitCostEgp?.toString() ?? null,
          });
          // Quantity stock has no per-location balance: the shelf is remembered as an item location.
          if (line.locationId)
            await this.tx.client.itemLocation.upsert({
              where: { itemId_locationId: { itemId: line.itemId, locationId: line.locationId } },
              update: {},
              create: { itemId: line.itemId, locationId: line.locationId },
            });
        }
      }
      await this.tx.client.document.update({
        where: { id: documentId },
        data: { status: 'POSTED', postedAt: now, postedById: this.ctx.userId! },
      });
      await this.audit.record({
        action: POST,
        entityType: 'Document',
        entityId: documentId,
        factoryId: doc.factoryId,
        before: { status: 'DRAFT' },
        after: {
          status: 'POSTED',
          docNo: docNoOf(
            { type: 'OPENING_BALANCE', year, number, status: 'POSTED' },
            doc.factory.code,
          ),
          warehouseId: wh.id,
          totals,
        },
      });
      return this.detail(documentId);
    });
  }

  // ───────────────────────────── live date ─────────────────────────────

  /** Owner-only: from this moment the warehouse takes normal documents and no more opening balances. */
  async setLiveFrom(warehouseId: string, liveFrom: Date | null) {
    const w = await this.warehouse(warehouseId);
    await this.access.require(POST, { warehouseId, factoryId: w.factoryId });
    return this.tx.run(async () => {
      const before = await this.tx.client.warehouse.findUniqueOrThrow({
        where: { id: warehouseId },
      });
      const after = await this.tx.client.warehouse.update({
        where: { id: warehouseId },
        data: { liveFrom },
      });
      await this.audit.record({
        action: POST,
        entityType: 'Warehouse',
        entityId: warehouseId,
        factoryId: w.factoryId,
        before: { liveFrom: before.liveFrom },
        after: { liveFrom: after.liveFrom },
      });
      return { id: after.id, code: after.code, liveFrom: after.liveFrom };
    });
  }
}
