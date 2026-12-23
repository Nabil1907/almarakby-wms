import { Injectable } from '@nestjs/common';
import { badRequest, notFound } from '../../common/errors';
import { formatSeriesNo } from '../../common/document-number';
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
    private readonly ctx: RequestContext,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly documentPdf: DocumentPdfService,
    private readonly settings: SettingsService,
  ) {}

  async list(q: SeriesListQuery) {
    await this.access.require(
      'series.reconcile',
      q.factoryId ? { factoryId: q.factoryId } : undefined,
    );
    const where = {
      ...(q.factoryId ? { factoryId: q.factoryId } : {}),
      ...(q.status === 'open'
        ? { isClosed: false }
        : q.status === 'closed'
          ? { isClosed: true }
          : {}),
    };
    const rows = await this.tx.client.series.findMany({
      where,
      include: { factory: true, customer: true },
      orderBy: { createdAt: 'desc' },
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
      await this.tx.client
        .$executeRaw`SELECT 1 FROM factories WHERE id = ${dto.factoryId}::uuid FOR UPDATE`;
      const factory = await this.tx.client.factory.findUniqueOrThrow({
        where: { id: dto.factoryId },
      });

      let no: number;
      let customerId = dto.customerId ?? null;
      if (dto.customerFabricOrderId) {
        const order = await this.tx.client.customerFabricOrder.findUnique({
          where: { id: dto.customerFabricOrderId },
        });
        if (!order || order.factoryId !== dto.factoryId)
          throw badRequest(
            'ORDER_NOT_FOUND',
            'الطلبية غير موجودة في هذا المصنع',
            undefined,
            'Order not found in this factory',
          );
        customerId = order.customerId;
        const alreadyCut = await this.tx.client.series.findFirst({
          where: { customerFabricOrderId: dto.customerFabricOrderId },
        });
        if (!alreadyCut) {
          // First cut: reuse the order's own number (Sprint 6, section 2) — no fresh number taken.
          no = order.number;
        } else {
          no = factory.seriesNextNo;
          await this.tx.client.factory.update({
            where: { id: dto.factoryId },
            data: { seriesNextNo: no + 1 },
          });
        }
      } else {
        no = factory.seriesNextNo;
        await this.tx.client.factory.update({
          where: { id: dto.factoryId },
          data: { seriesNextNo: no + 1 },
        });
      }

      const series = await this.tx.client.series.create({
        data: {
          factoryId: dto.factoryId,
          no,
          customerId,
          customerFabricOrderId: dto.customerFabricOrderId ?? null,
          notes: dto.notes ?? null,
          createdById: userId,
        },
      });
      if (dto.plan?.length) {
        await this.tx.client.seriesPlanLine.createMany({
          data: dto.plan.map((p) => ({
            seriesId: series.id,
            itemId: p.itemId,
            plannedQty: p.plannedQty,
          })),
        });
      }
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
      await this.tx.client.seriesPlanLine.deleteMany({ where: { seriesId: id } });
      if (dto.plan.length)
        await this.tx.client.seriesPlanLine.createMany({
          data: dto.plan.map((p) => ({ seriesId: id, itemId: p.itemId, plannedQty: p.plannedQty })),
        });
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

  private async load(id: string) {
    const series = await this.tx.client.series.findUnique({
      where: { id },
      include: { factory: true, customer: true },
    });
    if (!series) throw notFound('السري غير موجود', 'Series not found');
    return series;
  }

  /** One row per size SKU seen either in the plan or in a finished-goods receipt against this series. */
  async reconciliation(
    seriesId: string,
  ): Promise<
    {
      itemId: string;
      planned: number;
      received: number;
      unexplained: number;
      explained: { reason: string; qty: number }[];
    }[]
  > {
    const [plan, lines, variances] = await Promise.all([
      this.tx.client.seriesPlanLine.findMany({ where: { seriesId } }),
      this.tx.client.documentLine.findMany({
        where: { document: { type: 'FINISHED_RECEIPT', seriesId, status: 'POSTED' } },
      }),
      this.tx.client.seriesVariance.findMany({ where: { seriesId } }),
    ]);
    const itemIds = new Set<string>([
      ...plan.map((p) => p.itemId),
      ...lines.map((l) => l.itemId),
      ...variances.map((v) => v.itemId),
    ]);
    return [...itemIds].map((itemId) => {
      const planned = plan.find((p) => p.itemId === itemId)?.plannedQty ?? 0;
      const received = lines
        .filter((l) => l.itemId === itemId)
        .reduce((s, l) => s + Number(l.qtyActual ?? 0), 0);
      const itemVariances = variances.filter((v) => v.itemId === itemId);
      const explainedTotal = itemVariances.reduce((s, v) => s + Number(v.qty), 0);
      const diff = planned - received;
      return {
        itemId,
        planned,
        received,
        unexplained: diff - explainedTotal,
        explained: VARIANCE_REASONS.map((reason) => ({
          reason,
          qty: itemVariances
            .filter((v) => v.reason === reason)
            .reduce((s, v) => s + Number(v.qty), 0),
        })).filter((r) => r.qty > 0),
      };
    });
  }

  async get(id: string) {
    const series = await this.load(id);
    await this.access.require('series.reconcile', { factoryId: series.factoryId });
    const reconciliation = await this.reconciliation(id);
    return {
      ...series,
      displayNo: formatSeriesNo(series.factory.seriesPrefix, series.no),
      reconciliation,
    };
  }

  async recordVariance(id: string, dto: RecordVarianceDto) {
    const userId = this.ctx.requireUserId();
    const series = await this.load(id);
    await this.access.require('series.reconcile', { factoryId: series.factoryId });
    if (series.isClosed)
      throw badRequest('SERIES_CLOSED', 'السري مقفول', undefined, 'This series is closed');
    return this.tx.run(async () => {
      const row = await this.tx.client.seriesVariance.create({
        data: {
          seriesId: id,
          itemId: dto.itemId,
          reason: dto.reason,
          qty: dto.qty,
          note: dto.note ?? null,
          createdById: userId,
        },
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

  /** Fabric issued to the cutting floor for this series, minus what came back (cutting returns)
   *  and what was written off (FABRIC_CONSUMED variance). Sprint 6, section 4. */
  async fabricOutstanding(
    seriesId: string,
  ): Promise<
    { itemId: string; issued: string; returned: string; consumed: string; outstanding: string }[]
  > {
    const [issues, returns, consumed] = await Promise.all([
      this.tx.client.documentLine.findMany({
        where: {
          document: {
            type: 'FABRIC_ISSUE',
            seriesId,
            fabricIssueKind: 'TO_CUTTING',
            status: 'POSTED',
          },
        },
        include: { rolls: true },
      }),
      this.tx.client.documentLine.findMany({
        where: { document: { type: 'CUTTING_RETURN', seriesId, status: 'POSTED' } },
        include: { rolls: true },
      }),
      this.tx.client.seriesVariance.findMany({ where: { seriesId, reason: 'FABRIC_CONSUMED' } }),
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
    const reconciliation = await this.reconciliation(id);
    const unexplainedItems = reconciliation.filter((r) => r.unexplained !== 0);
    if (unexplainedItems.length > 0)
      throw badRequest(
        'UNEXPLAINED_DIFFERENCE',
        'فيه فروق لسه من غير تفسير',
        { items: unexplainedItems.map((r) => r.itemId) },
        'There are still unexplained differences',
      );
    const variances = await this.tx.client.seriesVariance.findMany({
      where: { seriesId: id, reason: 'STILL_IN_PRODUCTION' },
    });
    if (variances.length > 0)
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
    return this.tx.run(async () => {
      const after = await this.tx.client.series.update({
        where: { id },
        data: { isClosed: true, closedAt: new Date(), closedById: userId },
      });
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
    const series = await this.tx.client.series.findUnique({
      where: { id },
      include: { factory: true, customer: true, closedBy: { select: { fullNameAr: true } } },
    });
    if (!series) throw notFound('السري غير موجود', 'Series not found');
    await this.access.require('series.reconcile', { factoryId: series.factoryId });

    const [planLines, fabricLines] = await Promise.all([
      this.tx.client.seriesPlanLine.findMany({
        where: { seriesId: id },
        include: {
          item: { include: { parentItem: { include: { base: { include: { category: true } } } } } },
        },
      }),
      this.tx.client.documentLine.findMany({
        where: {
          document: {
            type: 'FABRIC_ISSUE',
            seriesId: id,
            fabricIssueKind: 'TO_CUTTING',
            status: 'POSTED',
          },
        },
        include: {
          item: {
            include: {
              base: { include: { category: true } },
              color: true,
              customer: true,
              design: true,
            },
          },
          rolls: true,
        },
      }),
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
        bySize: singleFabric ? planBySize : {},
      };
    });

    const printer = await this.tx.client.user.findUnique({
      where: { id: this.ctx.requireUserId() },
      select: { fullNameAr: true },
    });
    const settings = await this.settings.getAll();
    const displayNo = formatSeriesNo(series.factory.seriesPrefix, series.no);
    return this.documentPdf.renderSeriesCard({
      company: {
        legalNameAr: settings['company.legalNameAr'],
        addressAr: series.factory.addressAr ?? series.factory.nameAr,
      },
      printedBy: printer?.fullNameAr ?? '',
      printedAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
      sizes,
      doc: {
        number: displayNo,
        seriesNo: displayNo,
        factory: series.factory.nameAr,
        date: series.createdAt.toISOString().slice(0, 10),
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
