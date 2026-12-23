import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { cairoDate } from '../../common/cairo-time';
import { badRequest, notFound } from '../../common/errors';
import { formatSeriesNo } from '../../common/document-number';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { itemCell, qtyCell, SimplePaperService } from '../documents/simple-paper.service';
import { AccessService } from '../rbac/access.service';
import type {
  CreateCustomerFabricOrderDto,
  CustomerFabricOrderListQuery,
} from './customer-fabric-orders.dto';
import { CustomerFabricOrderRepository } from './customer-fabric-order.repository';
import { FactoryRepository } from '../structure/factory.repository';
import { RollRepository } from '../stock/roll.repository';

type Moved = {
  lines: {
    itemId: string;
    qtyActual: Decimal.Value | null;
    rolls: { actualLength: Decimal.Value | null }[];
  }[];
};
/** Metres (or pieces) per item over these documents. */
function sumByItem(docs: Moved[]): Map<string, Decimal> {
  const out = new Map<string, Decimal>();
  for (const l of docs.flatMap((d) => d.lines)) {
    const total = l.rolls.length
      ? l.rolls.reduce((s, r) => s.plus(r.actualLength ?? 0), new Decimal(0))
      : new Decimal(l.qtyActual ?? 0);
    out.set(l.itemId, (out.get(l.itemId) ?? new Decimal(0)).plus(total));
  }
  return out;
}

/** طلبية عميل: replaces the old lower-store order book. Numbered from the factory's own series
 *  counter (Sprint 6, section 2) — the series cut from it reuses the same number. */
@Injectable()
export class CustomerFabricOrdersService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly orders: CustomerFabricOrderRepository,
    private readonly factories: FactoryRepository,
    private readonly rolls: RollRepository,
    private readonly ctx: RequestContext,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly papers: SimplePaperService,
  ) {}

  async list(q: CustomerFabricOrderListQuery) {
    // Whoever receives or issues a customer's fabric has to say which order it is for.
    const seen = await this.access.visible(
      ['fabric_orders.manage', 'receipts.create', 'fabric.issue'],
      q.factoryId,
    );
    const page = Number(q.page ?? 1);
    const { items, total } = await this.orders.findPage(q, seen, page);
    return {
      items: items.map((o) => ({
        ...o,
        displayNo: formatSeriesNo(o.factory.seriesPrefix, o.number),
      })),
      total,
      page,
      pageSize: 50,
    };
  }

  async create(dto: CreateCustomerFabricOrderDto) {
    const userId = this.ctx.requireUserId();
    await this.access.require('fabric_orders.manage', { factoryId: dto.factoryId });
    if (dto.lines.length === 0)
      throw badRequest(
        'NO_LINES',
        'لازم صنف قماش واحد على الأقل',
        undefined,
        'At least one fabric item is required',
      );
    return this.tx.run(async () => {
      // Same locking pattern as SeriesService.open(): the order consumes the factory's next series
      // number; the series actually cut from it (series.open with customerFabricOrderId) reuses it.
      const factory = await this.factories.lockById(dto.factoryId);
      const number = factory.seriesNextNo;
      await this.factories.setSeriesNextNo(dto.factoryId, number + 1);
      const order = await this.orders.createWithLines(
        {
          number,
          factoryId: dto.factoryId,
          customerId: dto.customerId,
          model: dto.model ?? null,
          notes: dto.notes ?? null,
          createdById: userId,
        },
        dto.lines.map((l) => ({
          itemId: l.itemId,
          supplierColorNo: l.supplierColorNo ?? null,
          expectedMeters: l.expectedMeters ?? null,
        })),
      );
      await this.audit.record({
        action: 'fabric_orders.manage',
        entityType: 'CustomerFabricOrder',
        entityId: order.id,
        factoryId: dto.factoryId,
        before: null,
        after: { number: formatSeriesNo(factory.seriesPrefix, number), customerId: dto.customerId },
      });
      return this.get(order.id);
    });
  }

  private async load(id: string) {
    const order = await this.orders.findDetail(id);
    if (!order) throw notFound('الطلبية غير موجودة', 'Order not found');
    return order;
  }

  /** received / issued (by kind) / remaining per line, plus the remaining rolls and their lengths. */
  async get(id: string) {
    const order = await this.load(id);
    await this.access.require('fabric_orders.manage', { factoryId: order.factoryId });

    const itemIds = order.lines.map((l) => l.itemId);
    const [receipts, issues, returns] = await Promise.all([
      this.orders.findPostedReceipts(id),
      this.orders.findPostedIssues(id),
      this.orders.findPostedCuttingReturns(id),
    ]);
    const received = sumByItem(receipts);
    const returned = sumByItem(returns);
    const cut = sumByItem(
      issues.filter((d) => (d.fabricIssueKind ?? 'TO_CUTTING') === 'TO_CUTTING'),
    );
    const other = sumByItem(
      issues.filter((d) => (d.fabricIssueKind ?? 'TO_CUTTING') !== 'TO_CUTTING'),
    );
    const rolls = await this.rolls.findAvailableOfCustomer(itemIds, order.customerId);

    const lines = order.lines.map((l) => {
      const of = (m: Map<string, Decimal>) => m.get(l.itemId) ?? new Decimal(0);
      return {
        id: l.id,
        itemId: l.itemId,
        item: l.item,
        supplierColorNo: l.supplierColorNo,
        expectedMeters: l.expectedMeters,
        received: of(received).toFixed(3),
        issuedToCutting: of(cut).toFixed(3),
        returnedFromCutting: of(returned).toFixed(3),
        issuedOtherwise: of(other).toFixed(3),
        remaining: of(received).minus(of(cut)).plus(of(returned)).minus(of(other)).toFixed(3),
        remainingRolls: rolls
          .filter((r) => r.itemId === l.itemId)
          .map((r) => ({ id: r.id, code: r.code, remainingLength: r.remainingLength })),
      };
    });

    return { ...order, displayNo: formatSeriesNo(order.factory.seriesPrefix, order.number), lines };
  }

  async pdf(id: string) {
    const order = await this.get(id);
    return this.papers.print({
      audit: { action: 'fabric_orders.print', entityType: 'CustomerFabricOrder', entityId: id },
      factory: order.factory,
      doc: {
        titleAr: 'طلبية قماش عميل',
        titleEn: 'Customer Fabric Order',
        number: order.displayNo,
        facts: [
          { label: 'التاريخ', value: cairoDate(order.createdAt) },
          { label: 'العميل', value: order.customer.nameAr },
          ...(order.model ? [{ label: 'الموديل', value: order.model }] : []),
          { label: 'الحالة', value: order.status === 'CLOSED' ? 'مقفولة' : 'مفتوحة' },
        ],
        signs: [{ who: 'العميل' }, { who: 'أمين المخزن' }, { who: 'اعتماد' }],
        notes: order.notes,
      },
      columns: [
        { ar: 'الصنف', en: 'Item' },
        { ar: 'لون المورد', en: 'Supplier colour' },
        { ar: 'المتوقع', en: 'Expected' },
        { ar: 'وصل', en: 'Received' },
        { ar: 'راح القص', en: 'To cutting' },
        { ar: 'رجع من القص', en: 'Back from cutting' },
        { ar: 'خرج بطريقة تانية', en: 'Left otherwise' },
        { ar: 'الباقي', en: 'Remaining' },
      ],
      rows: order.lines.map((l) => [
        itemCell(l.item),
        { text: l.supplierColorNo ?? '' },
        ...[
          l.expectedMeters ?? 0,
          l.received,
          l.issuedToCutting,
          l.returnedFromCutting,
          l.issuedOtherwise,
          l.remaining,
        ].map((qty) => qtyCell(qty, l.item.base.stockUnit.nameAr)),
      ]),
    });
  }

  async close(id: string) {
    const order = await this.load(id);
    await this.access.require('fabric_orders.manage', { factoryId: order.factoryId });
    if (order.status === 'CLOSED')
      throw badRequest(
        'ALREADY_CLOSED',
        'الطلبية مقفولة بالفعل',
        undefined,
        'This order is already closed',
      );
    return this.tx.run(async () => {
      const after = await this.orders.close(id);
      await this.audit.record({
        action: 'fabric_orders.manage',
        entityType: 'CustomerFabricOrder',
        entityId: id,
        factoryId: order.factoryId,
        before: { status: order.status },
        after: { status: after.status },
      });
      return after;
    });
  }
}
