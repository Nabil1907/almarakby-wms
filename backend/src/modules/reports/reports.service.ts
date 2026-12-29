import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import ExcelJS from 'exceljs';
import { normalizeSearch } from '../../common/arabic-search';
import { cairoDate } from '../../common/cairo-time';
import { badRequest, notFound } from '../../common/errors';
import { ENUM_LABELS } from '../../common/labels.ar';
import { ENUM_LABELS_EN } from '../../common/labels.en';
import { RequestContext } from '../../common/request-context';
import { AccessService } from '../rbac/access.service';
import { PermissionService } from '../rbac/permission.service';
import { ProductionBoardService } from '../production/production-board.service';
import { docNoOf, loadScope } from '../stock/stock-view';
import { WarehouseRepository } from '../structure/warehouse.repository';
import { REPORTS, type ReportColumn, type ReportDefinition } from './report-catalog';
import type { ReportQuery } from './report.dto';
import { MAX_ROWS, ReportRepository, type RawRow, type ReportScope } from './report.repository';

type Cell = string | null;
type Row = Record<string, Cell>;

const LABELS: Record<string, { ar: string; en: string }> = {
  SCRAP: { ar: 'هالك', en: 'Scrap' },
  COUNT: { ar: 'فرق جرد', en: 'Count difference' },
  TRANSFER: { ar: 'ناقص تحويل', en: 'Lost in transfer' },
  ACCEPT: { ar: 'اتقبل العجز', en: 'Accepted' },
  CLAIM_SUPPLIER: { ar: 'مطالبة المورد', en: 'Claimed from the supplier' },
  WAITING: { ar: 'مستني قرار', en: 'Awaiting a decision' },
};
const DECIMALS: Partial<Record<ReportColumn['type'], number>> = { qty: 3, money: 2, int: 0 };

/** The owner's reports: each one is a query and a list of columns; scope, prices and Excel are the same for all. */
@Injectable()
export class ReportsService {
  constructor(
    private readonly reports: ReportRepository,
    private readonly production: ProductionBoardService,
    private readonly warehouses: WarehouseRepository,
    private readonly perms: PermissionService,
    private readonly access: AccessService,
    private readonly ctx: RequestContext,
  ) {}

  list() {
    return REPORTS.map(({ key, ar, en, noteAr, noteEn, filters }) => ({
      key,
      ar,
      en,
      noteAr,
      noteEn,
      filters,
    }));
  }

  async run(key: string, q: ReportQuery) {
    const report = REPORTS.find((r) => r.key === key);
    if (!report) throw notFound('التقرير غير موجود', 'Report not found');
    for (const day of [q.from, q.to])
      if (day && !isRealDay(day))
        throw badRequest('BAD_DATE', 'التاريخ مش صحيح', { day }, 'That date does not exist');
    if (q.from && q.to && q.from > q.to)
      throw badRequest(
        'BAD_PERIOD',
        'تاريخ البداية بعد تاريخ النهاية',
        undefined,
        'The start date is after the end date',
      );
    const { scope, seesPrice, seesAnyPrice } = await this.scopeOf(q);
    const raw =
      report.key === 'series-in-production'
        ? await this.inProduction(scope)
        : await this.reports.run(report.key, scope);
    const truncated = raw.length > MAX_ROWS;
    // Without a price anywhere the column is not there at all, instead of standing empty.
    const columns = report.columns.filter((c) => c.type !== 'money' || seesAnyPrice);
    const rows = raw.slice(0, MAX_ROWS).map((r) => toRow(columns, r, seesPrice(r)));
    return { key: report.key, columns, rows, totals: totalsOf(columns, rows), truncated };
  }

  async excel(key: string, q: ReportQuery) {
    await this.access.require('export.excel');
    const { columns, rows, totals } = await this.run(key, q);
    const report = REPORTS.find((r) => r.key === key)!;
    return toExcel(report, columns, rows, totals, q.lang ?? 'ar');
  }

  /** PS-24: the cards of the board as rows. Suits the store has not counted yet are still in production. */
  private async inProduction({ factoryIds, search }: ReportScope): Promise<RawRow[]> {
    const cards = await this.production.running(factoryIds);
    const both = (parts: string[], labels: Record<string, string>, and: string) =>
      parts.map((p) => labels[p]).join(and);
    return cards
      .map((c) => ({
        series: c.seriesNo,
        factoryAr: c.factory.nameAr,
        factoryEn: c.factory.nameEn,
        code: c.model.code,
        itemAr: `${c.model.base.nameAr} ${c.model.variantNameAr}`,
        itemEn: `${c.model.base.nameEn} ${c.model.variantNameEn}`,
        partAr: both(c.parts, ENUM_LABELS.ProductionPart, ' و'),
        partEn: both(c.parts, ENUM_LABELS_EN.ProductionPart, ' and '),
        stageAr: c.stage.nameAr,
        stageEn: c.stage.nameEn,
        count: c.qty + c.waiting,
        days: c.days,
        lateAr: c.lateDays ? 'متأخر' : 'لأ',
        lateEn: c.lateDays ? 'Late' : 'No',
      }))
      .filter(
        (r) =>
          !search ||
          normalizeSearch(`${r.series} ${r.code} ${r.itemAr} ${r.itemEn}`).includes(search),
      );
  }

  /** 403 when it is not the caller's, 404 when there is no such place. */
  private async outside(scope: { warehouseId?: string; factoryId?: string }): Promise<never> {
    await this.access.require('reports.view', scope);
    throw notFound('المخزن أو المصنع غير موجود', 'Warehouse or factory not found');
  }

  /** The warehouses and factories of `reports.view`, narrowed by the filters; one outside them is refused. */
  private async scopeOf(q: ReportQuery) {
    const userId = this.ctx.requireUserId();
    const sc = await loadScope(this.warehouses, this.perms, userId, ['reports.view']);
    const whole = await this.access.visible(['reports.view']);
    if (q.warehouseId && !sc.byId.has(q.warehouseId))
      await this.outside({ warehouseId: q.warehouseId });
    const factories = [...new Set(sc.visible.map((w) => w.factoryId))].filter(
      (id) => whole === 'ALL' || whole.factoryIds.includes(id),
    );
    if (q.factoryId && !sc.visible.some((w) => w.factoryId === q.factoryId))
      await this.outside({ factoryId: q.factoryId });
    const factoryIds = factories.filter((id) => !q.factoryId || id === q.factoryId);
    const pricedFactories = new Set<string>();
    for (const factoryId of factoryIds)
      if (await this.perms.can(userId, 'prices.view', { factoryId }))
        pricedFactories.add(factoryId);
    const scope: ReportScope = {
      warehouseIds: sc.visible
        .filter((w) => !q.warehouseId || w.id === q.warehouseId)
        .filter((w) => !q.factoryId || w.factoryId === q.factoryId)
        .map((w) => w.id),
      factoryIds,
      from: q.from,
      to: q.to,
      search: normalizeSearch(q.q) || undefined,
      idleDays: q.days ?? 90,
    };
    return {
      scope,
      // A row of several factories together (sales) shows money only to who may see the prices of all of them.
      seesPrice: (r: RawRow) =>
        typeof r.warehouseId === 'string'
          ? sc.priced.has(r.warehouseId)
          : factoryIds.every((id) => pricedFactories.has(id)),
      seesAnyPrice: sc.priced.size > 0,
    };
  }
}

function toRow(columns: ReportColumn[], raw: RawRow, priced: boolean): Row {
  const label = LABELS[String(raw.kindCode ?? raw.decisionCode ?? 'WAITING')];
  const r: RawRow = {
    ...raw,
    kindAr: label?.ar,
    kindEn: label?.en,
    decisionAr: label?.ar,
    decisionEn: label?.en,
    docNo: raw.docType
      ? docNoOf({
          type: String(raw.docType),
          year: Number(raw.docYear),
          number: Number(raw.docNumber),
          status: String(raw.docStatus),
          factory: { code: String(raw.docFactory) },
        })
      : null,
  };
  const out: Row = {};
  for (const c of columns) {
    if (c.type === 'name') {
      out[`${c.key}Ar`] = text(r[`${c.key}Ar`]);
      out[`${c.key}En`] = text(r[`${c.key}En`]);
    } else if (c.type === 'money' && !priced) out[c.key] = null;
    else if (c.type === 'date') out[c.key] = r[c.key] ? cairoDate(r[c.key] as Date) : null;
    else if (c.type === 'code') out[c.key] = text(r[c.key]);
    else
      out[c.key] =
        r[c.key] == null ? null : new Decimal(String(r[c.key])).toFixed(DECIMALS[c.type]!);
  }
  return out;
}

/** `2026-02-31` has the right shape and is no day. */
const isRealDay = (d: string) => {
  const t = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().startsWith(d);
};

const text = (v: unknown): Cell => (v == null ? null : String(v));

function totalsOf(columns: ReportColumn[], rows: Row[]): Row {
  return Object.fromEntries(
    columns
      .filter((c) => c.total)
      .map((c) => [
        c.key,
        rows.reduce((sum, r) => sum.plus(r[c.key] ?? 0), new Decimal(0)).toFixed(DECIMALS[c.type]!),
      ]),
  );
}

const FORMATS: Partial<Record<ReportColumn['type'], string>> = {
  qty: '#,##0.###',
  money: '#,##0.00',
  int: '#,##0',
};

/** Numbers stay numbers, so Excel can sum and sort them. */
async function toExcel(
  report: ReportDefinition,
  columns: ReportColumn[],
  rows: Row[],
  totals: Row,
  lang: 'ar' | 'en',
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(report[lang].replace(/[\\/?*[\]:]/g, ' ').slice(0, 31), {
    views: [{ rightToLeft: lang === 'ar', state: 'frozen', ySplit: 1 }],
  });
  const suffix = lang === 'ar' ? 'Ar' : 'En';
  ws.columns = columns.map((c) => ({
    header: c[lang],
    key: c.key,
    width: c.type === 'name' ? 28 : 16,
    style: FORMATS[c.type] ? { numFmt: FORMATS[c.type] } : {},
  }));
  const cells = (r: Row) =>
    Object.fromEntries(
      columns.map((c) => {
        const v = r[c.type === 'name' ? `${c.key}${suffix}` : c.key];
        return [c.key, v != null && FORMATS[c.type] ? Number(v) : v];
      }),
    );
  for (const r of rows) ws.addRow(cells(r));
  ws.getRow(1).font = { bold: true };
  if (rows.length && Object.keys(totals).length) {
    const row = ws.addRow(cells(totals));
    row.font = { bold: true };
    if (!columns[0].total) row.getCell(1).value = lang === 'ar' ? 'الإجمالي' : 'Total';
  }
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  return Buffer.from(await wb.xlsx.writeBuffer());
}
