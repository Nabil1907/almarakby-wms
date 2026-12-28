import { Injectable } from '@nestjs/common';
import { cairoDate, cairoDateTime } from '../../common/cairo-time';
import { badRequest, notFound } from '../../common/errors';
import { formatSeriesNo } from '../../common/document-number';
import type { PermissionKey } from '../../common/permissions';
import { sizeGridFor } from '../../common/size-grid';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { DocumentPdfService } from '../documents/document-pdf.service';
import { AccessService } from '../rbac/access.service';
import { SettingsService } from '../settings/settings.service';
import type {
  OpenSeriesDto,
  RecordVarianceDto,
  SeriesListQuery,
  SetSeriesPlanDto,
} from './series.dto';
import { SeriesRepository } from './series.repository';
import { FactoryRepository } from '../structure/factory.repository';
import { CustomerFabricOrderRepository } from '../fabric/customer-fabric-order.repository';
import { ItemRepository } from '../catalog/item.repository';
import { ProductionMoveRepository } from '../production/production-move.repository';
import { ProductionStoreLink } from '../production/production-store-link.service';
import { UserRepository } from '../users/user.repository';

/** Any of these lets a user read a series; a warehouse grant is enough for the series of its factory. */
const VIEW_KEYS: PermissionKey[] = ['series.reconcile', 'series.manage', 'series.view'];

const VARIANCE_REASONS = [
  'STILL_IN_PRODUCTION',
  'CUTTING_WASTE',
  'PRODUCTION_WASTE',
  'OTHER',
] as const;

// FABRIC_CONSUMED (a write-off of fabric left on the cutting floor when a series closes, Sprint 6
// section 4) is a separate reason on the same SeriesVariance model, validated in series.dto.ts;
// it's excluded from the finished-goods reconciliation above on purpose.

@Injectable()
export class SeriesService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly seriesRows: SeriesRepository,
    private readonly factories: FactoryRepository,
    private readonly fabricOrders: CustomerFabricOrderRepository,
    private readonly items: ItemRepository,
    private readonly users: UserRepository,
    private readonly production: ProductionMoveRepository,
    private readonly inside: ProductionStoreLink,
    private readonly ctx: RequestContext,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly documentPdf: DocumentPdfService,
    private readonly settings: SettingsService,
  ) {}

  async list(q: SeriesListQuery) {
    const seen = await this.access.visible(VIEW_KEYS, q.factoryId);
    const rows = await this.seriesRows.findList(seen, {
      isClosed: q.status === 'open' ? false : q.status === 'closed' ? true : undefined,
    });
    const withNo = rows.map((s) => ({
      ...s,
      displayNo: formatSeriesNo(s.factory.seriesPrefix, s.no),
    }));
    if (q.hasUnexplained !== 'true') return withNo;
    const reconciled = await Promise.all(
      withNo.map(async (s) => ({ s, rec: await this.reconciliation(s.id) })),
    );
    return reconciled.filter(({ rec }) => rec.some((r) => r.unexplained !== 0)).map(({ s }) => s);
  }

  async open(dto: OpenSeriesDto) {
    const userId = this.ctx.requireUserId();
    await this.access.require('series.manage', { factoryId: dto.factoryId });
    return this.tx.run(async () => {
      const factory = await this.factories.lockById(dto.factoryId);

      let no: number;
      let customerId = dto.customerId ?? null;
      if (dto.customerFabricOrderId) {
        const order = await this.fabricOrders.findById(dto.customerFabricOrderId);
        if (!order || order.factoryId !== dto.factoryId)
          throw badRequest(
            'ORDER_NOT_FOUND',
            'الطلبية غير موجودة في هذا المصنع',
            undefined,
            'Order not found in this factory',
          );
        customerId = order.customerId;
        const alreadyCut = await this.seriesRows.findFirstOfFabricOrder(dto.customerFabricOrderId);
        if (!alreadyCut) {
          // First cut: reuse the order's own number (Sprint 6, section 2) — no fresh number taken.
          no = order.number;
        } else {
          no = factory.seriesNextNo;
          await this.factories.setSeriesNextNo(dto.factoryId, no + 1);
        }
      } else {
        no = factory.seriesNextNo;
        await this.factories.setSeriesNextNo(dto.factoryId, no + 1);
      }

      const series = await this.seriesRows.create({
        factoryId: dto.factoryId,
        no,
        customerId,
        customerFabricOrderId: dto.customerFabricOrderId ?? null,
        notes: dto.notes ?? null,
        createdById: userId,
      });
      if (dto.plan?.length) await this.seriesRows.replacePlan(series.id, dto.plan);
      await this.audit.record({
        action: 'series.manage',
        entityType: 'Series',
        entityId: series.id,
        factoryId: dto.factoryId,
        before: null,
        after: { no: formatSeriesNo(factory.seriesPrefix, no) },
      });
      return { ...series, displayNo: formatSeriesNo(factory.seriesPrefix, no) };
    });
  }

  async setPlan(id: string, dto: SetSeriesPlanDto) {
    const series = await this.load(id);
    await this.access.require('series.manage', { factoryId: series.factoryId });
    if (series.isClosed)
      throw badRequest('SERIES_CLOSED', 'السري مقفول', undefined, 'This series is closed');
    return this.tx.run(async () => {
      await this.assertStartedModelsStay(id, dto);
      await this.seriesRows.replacePlan(id, dto.plan);
      await this.audit.record({
        action: 'series.manage',
        entityType: 'Series',
        entityId: id,
        factoryId: series.factoryId,
        before: null,
        after: { planLines: dto.plan.length },
      });
      return this.get(id);
    });
  }

  /** The plan of a model that started may change its counts, but not drop a size: its pieces are being made. */
  private async assertStartedModelsStay(id: string, dto: SetSeriesPlanDto) {
    // Held, so that cutting cannot start between this look and the new plan.
    await this.production.lockSeries(id);
    const started = await this.production.findStartedItemIds(id);
    if (started.size === 0) return;
    const kept = new Set(dto.plan.filter((l) => l.plannedQty > 0).map((l) => l.itemId));
    const dropped = (await this.seriesRows.findPlanWithModel(id)).filter(
      (l) =>
        l.plannedQty > 0 &&
        !kept.has(l.itemId) &&
        !!l.item.parentItemId &&
        started.has(l.item.parentItemId),
    );
    if (dropped.length === 0) return;
    const sizes = dropped.map((l) => l.item.size).join('، ');
    throw badRequest(
      'MODEL_IN_PRODUCTION',
      `الموديل ده بدأ تشغيل، فمينفعش تشيل مقاسات من خطته (${sizes})`,
      { items: dropped.map((l) => l.itemId) },
    );
  }

  /** PS-10: suits that can no longer be completed because pieces were ruined, and that nobody has explained yet. */
  private async ruinedSuits(seriesId: string): Promise<Map<string, number>> {
    const byItem = new Map<string, { cut: number; wasted: number }[]>();
    for (const r of await this.production.findCutAndWaste(seriesId))
      byItem.set(r.item_id, [...(byItem.get(r.item_id) ?? []), r]);
    return new Map(
      [...byItem].map(([itemId, parts]) => [
        itemId,
        Math.min(...parts.map((p) => p.cut)) - Math.min(...parts.map((p) => p.cut - p.wasted)),
      ]),
    );
  }

  private async load(id: string) {
    const series = await this.seriesRows.findWithParties(id);
    if (!series) throw notFound('السري غير موجود', 'Series not found');
    return series;
  }

  /** One row per size SKU seen either in the plan or in a finished-goods receipt against this series. */
  async reconciliation(seriesId: string): Promise<
    {
      itemId: string;
      planned: number;
      received: number;
      unexplained: number;
      explained: { reason: string; qty: number }[];
    }[]
  > {
    const [plan, lines, variances] = await Promise.all([
      this.seriesRows.findPlan(seriesId),
      this.seriesRows.findFinishedReceiptLines(seriesId),
      this.seriesRows.findVariances(seriesId),
    ]);
    // Fabric written off is metres of fabric, not missing pieces.
    const pieces = variances.filter((v) => v.reason !== 'FABRIC_CONSUMED');
    const itemIds = new Set<string>([
      ...plan.map((p) => p.itemId),
      ...lines.map((l) => l.itemId),
      ...pieces.map((v) => v.itemId),
    ]);
    return [...itemIds].map((itemId) => {
      const planned = plan.find((p) => p.itemId === itemId)?.plannedQty ?? 0;
      const received = lines
        .filter((l) => l.itemId === itemId)
        .reduce((s, l) => s + Number(l.qtyActual ?? 0), 0);
      const sumOf = (reason: string) =>
        pieces
          .filter((v) => v.itemId === itemId && v.reason === reason)
          .reduce((s, v) => s + Number(v.qty), 0);
      const diff = planned - received;
      const gap = diff - sumOf('CUTTING_WASTE') - sumOf('PRODUCTION_WASTE');
      // Waste explains missing pieces only; "other" explains a gap either way, also pieces above the plan.
      const left = Math.sign(gap) * Math.max(0, Math.abs(gap) - sumOf('OTHER'));
      // "Still in production" covers only what is still missing: it ends when the pieces arrive.
      const still = Math.min(sumOf('STILL_IN_PRODUCTION'), Math.max(0, left));
      return {
        itemId,
        planned,
        received,
        unexplained: left - still || 0, // never -0
        explained: VARIANCE_REASONS.map((reason) => ({
          reason,
          qty: reason === 'STILL_IN_PRODUCTION' ? still : sumOf(reason),
        })).filter((r) => r.qty > 0),
      };
    });
  }

  async get(id: string) {
    const series = await this.load(id);
    await this.access.visible(VIEW_KEYS, series.factoryId);
    const [rows, floor, ruined] = await Promise.all([
      this.reconciliation(id),
      this.fabricOutstanding(id),
      this.ruinedSuits(id),
    ]);
    const items = new Map(
      (await this.items.findByIdsWithCategory([...rows, ...floor].map((r) => r.itemId))).map(
        (i) => [i.id, i],
      ),
    );
    const reconciliation = rows.map((r) => {
      const known = r.explained.find((e) => e.reason === 'PRODUCTION_WASTE')?.qty ?? 0;
      return {
        ...r,
        item: items.get(r.itemId),
        /** Offered as a PRODUCTION_WASTE variance; a person records it. */
        suggestedWaste: Math.max(0, Math.min(r.unexplained, (ruined.get(r.itemId) ?? 0) - known)),
      };
    });
    return {
      ...series,
      displayNo: formatSeriesNo(series.factory.seriesPrefix, series.no),
      reconciliation,
      /** Fabric cut for this series: what is still on the cutting floor must be 0 to close it. */
      fabric: floor.map((f) => ({ ...f, item: items.get(f.itemId) })),
    };
  }

  async recordVariance(id: string, dto: RecordVarianceDto) {
    const userId = this.ctx.requireUserId();
    const series = await this.load(id);
    await this.access.require('series.reconcile', { factoryId: series.factoryId });
    if (series.isClosed)
      throw badRequest('SERIES_CLOSED', 'السري مقفول', undefined, 'This series is closed');
    if (dto.reason === 'FABRIC_CONSUMED') await this.assertOnFloor(id, dto.itemId, dto.qty);
    else if (!Number.isInteger(dto.qty))
      throw badRequest(
        'WHOLE_PIECES',
        'عدد القطع لازم يكون رقم صحيح',
        undefined,
        'Pieces must be a whole number',
      );
    return this.tx.run(async () => {
      const row = await this.seriesRows.createVariance({
        seriesId: id,
        itemId: dto.itemId,
        reason: dto.reason,
        qty: dto.qty,
        note: dto.note ?? null,
        createdById: userId,
      });
      await this.audit.record({
        action: 'series.reconcile',
        entityType: 'SeriesVariance',
        entityId: row.id,
        factoryId: series.factoryId,
        before: null,
        after: { itemId: dto.itemId, reason: dto.reason, qty: dto.qty },
      });
      return row;
    });
  }

  /** Refuses to take more of a fabric off the cutting floor than is on it: the series could never close. */
  async assertOnFloor(seriesId: string, itemId: string, qty: number) {
    const row = (await this.fabricOutstanding(seriesId)).find((f) => f.itemId === itemId);
    const left = Number(row?.outstanding ?? 0);
    if (qty > left + 0.0005)
      throw badRequest(
        'MORE_THAN_ON_FLOOR',
        `الموجود على القص من الصنف ده ${left} بس`,
        { itemId, outstanding: left },
        `Only ${left} of this fabric is on the cutting floor`,
      );
  }

  /** Fabric issued to the cutting floor for this series, minus what came back (cutting returns)
   *  and what was written off (FABRIC_CONSUMED variance). Sprint 6, section 4. */
  async fabricOutstanding(
    seriesId: string,
  ): Promise<
    { itemId: string; issued: string; returned: string; consumed: string; outstanding: string }[]
  > {
    const [issues, returns, consumed] = await Promise.all([
      this.seriesRows.findFabricIssueLines(seriesId),
      this.seriesRows.findCuttingReturnLines(seriesId),
      this.seriesRows.findVariances(seriesId, 'FABRIC_CONSUMED'),
    ]);
    const lineQty = (l: { qtyActual: unknown; rolls: { actualLength: unknown }[] }) =>
      l.rolls.length > 0
        ? l.rolls.reduce((s, r) => s + Number(r.actualLength ?? 0), 0)
        : Number(l.qtyActual ?? 0);
    const itemIds = new Set([
      ...issues.map((l) => l.itemId),
      ...returns.map((l) => l.itemId),
      ...consumed.map((v) => v.itemId),
    ]);
    return [...itemIds].map((itemId) => {
      const issued = issues.filter((l) => l.itemId === itemId).reduce((s, l) => s + lineQty(l), 0);
      const returned = returns
        .filter((l) => l.itemId === itemId)
        .reduce((s, l) => s + lineQty(l), 0);
      const consumedQty = consumed
        .filter((v) => v.itemId === itemId)
        .reduce((s, v) => s + Number(v.qty), 0);
      return {
        itemId,
        issued: issued.toFixed(3),
        returned: returned.toFixed(3),
        consumed: consumedQty.toFixed(3),
        outstanding: (issued - returned - consumedQty).toFixed(3),
      };
    });
  }

  async close(id: string) {
    const userId = this.ctx.requireUserId();
    const series = await this.load(id);
    await this.access.require('series.reconcile', { factoryId: series.factoryId });
    if (series.isClosed)
      throw badRequest(
        'ALREADY_CLOSED',
        'السري مقفول بالفعل',
        undefined,
        'This series is already closed',
      );
    return this.tx.run(async () => {
      // Held from here on: no piece moves between these checks and the closing.
      await this.inside.assertNothingInside(id);
      const reconciliation = await this.reconciliation(id);
      const unexplainedItems = reconciliation.filter((r) => r.unexplained !== 0);
      if (unexplainedItems.length > 0)
        throw badRequest(
          'UNEXPLAINED_DIFFERENCE',
          'فيه فروق لسه من غير تفسير',
          { items: unexplainedItems.map((r) => r.itemId) },
          'There are still unexplained differences',
        );
      if (reconciliation.some((r) => r.explained.some((e) => e.reason === 'STILL_IN_PRODUCTION')))
        throw badRequest(
          'STILL_IN_PRODUCTION',
          'لسه في كمية في التشغيل',
          undefined,
          'Some pieces are still in production',
        );
      const fabric = await this.fabricOutstanding(id);
      const unaccountedFabric = fabric.filter((f) => Number(f.outstanding) !== 0);
      if (unaccountedFabric.length > 0)
        throw badRequest(
          'FABRIC_UNACCOUNTED',
          'فيه قماش لسه على القص من غير رجوع أو إعدام',
          { items: unaccountedFabric.map((f) => f.itemId) },
          'There is still fabric on the cutting floor, neither returned nor written off',
        );
      const after = await this.seriesRows.close(id, userId);
      await this.audit.record({
        action: 'series.reconcile',
        entityType: 'Series',
        entityId: id,
        factoryId: series.factoryId,
        before: { isClosed: false },
        after: { isClosed: true },
      });
      return after;
    });
  }

  /** كارت السري: the cutting plan for one series (fabrics, meters, planned pieces by size). The
   *  schema only tracks planned pieces per finished SKU (`SeriesPlanLine`), not per fabric color —
   *  there is no SeriesFabricLine-type model. When exactly one fabric color was cut for the series
   *  there's no ambiguity, so the planned breakdown is shown against it; with more than one fabric
   *  color the per-size cells are honestly left blank rather than guessed (README#Assumptions). */
  async pdf(id: string): Promise<Buffer> {
    const series = await this.seriesRows.findForPrint(id);
    if (!series) throw notFound('السري غير موجود', 'Series not found');
    await this.access.visible(VIEW_KEYS, series.factoryId);

    const [planLines, fabricLines] = await Promise.all([
      this.seriesRows.findPlanWithModel(id),
      this.seriesRows.findFabricIssueLinesWithItem(id),
    ]);

    const planBySize: Record<string, number> = {};
    for (const p of planLines) {
      if (p.item.size) planBySize[p.item.size] = (planBySize[p.item.size] ?? 0) + p.plannedQty;
    }
    const firstModel = planLines.find((p) => p.item.parentItem)?.item.parentItem ?? null;
    const model = firstModel ? `${firstModel.base.code} — ${firstModel.base.nameAr}` : '';
    const sizes = [...sizeGridFor(firstModel?.base.category.code ?? 'FINISHED')];

    const byFabricItem = new Map<string, typeof fabricLines>();
    for (const l of fabricLines) {
      const arr = byFabricItem.get(l.itemId) ?? [];
      arr.push(l);
      byFabricItem.set(l.itemId, arr);
    }
    const singleFabric = byFabricItem.size === 1;
    const lines = [...byFabricItem.entries()].map(([, ls]) => {
      const item = ls[0].item;
      const meters = ls.reduce(
        (s, l) =>
          s +
          (l.rolls.length > 0
            ? l.rolls.reduce((rs, r) => rs + Number(r.actualLength ?? 0), 0)
            : Number(l.qtyActual ?? 0)),
        0,
      );
      return {
        code: item.code,
        design: item.design
          ? `${String(item.design.serialNo).padStart(3, '0')} · ${item.designNo ?? ''}`
          : (item.designNo ?? undefined),
        color: item.color?.nameAr ?? undefined,
        hex: item.colorHex ?? undefined,
        meters,
        unit: item.base.stockUnit,
        bySize: singleFabric ? planBySize : {},
      };
    });

    const printedBy = await this.users.findArabicName(this.ctx.requireUserId());
    const settings = await this.settings.getAll();
    const displayNo = formatSeriesNo(series.factory.seriesPrefix, series.no);
    return this.documentPdf.renderSeriesCard({
      company: {
        legalNameAr: settings['company.legalNameAr'],
        addressAr: series.factory.addressAr ?? series.factory.nameAr,
      },
      printedBy: printedBy ?? '',
      printedAt: cairoDateTime(new Date()),
      sizes,
      doc: {
        number: displayNo,
        seriesNo: displayNo,
        factory: series.factory.nameAr,
        date: cairoDate(series.createdAt),
        model,
        customer: series.customer?.nameAr ?? undefined,
        cuttingBy: undefined,
        storeBy: undefined,
        approvedBy: series.closedBy?.fullNameAr ?? undefined,
      },
      lines,
    });
  }
}
