import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { badRequest, notFound } from '../../common/errors';
import { formatSeriesNo } from '../../common/document-number';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { AccessService } from '../rbac/access.service';
import type {
  CreateCustomerFabricOrderDto,
  CustomerFabricOrderListQuery,
} from './customer-fabric-orders.dto';
import { CustomerFabricOrderRepository } from './customer-fabric-order.repository';
import { FactoryRepository } from '../structure/factory.repository';
import { RollRepository } from '../stock/roll.repository';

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
  ) {}

  async list(q: CustomerFabricOrderListQuery) {
    await this.access.require(
      'fabric_orders.manage',
      q.factoryId ? { factoryId: q.factoryId } : undefined,
    );
    const page = Number(q.page ?? 1);
    const { items, total } = await this.orders.findPage(q, page);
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
    const [receipts, issues] = await Promise.all([
      this.orders.findPostedReceipts(id),
      this.orders.findPostedIssues(id),
    ]);
    const received = new Map<string, Decimal>();
    for (const r of receipts) {
      for (const l of r.lines) {
        if (!itemIds.includes(l.itemId)) continue;
        const total =
          l.rolls.length > 0
            ? l.rolls.reduce(
                (s, x) => s.plus(x.actualLength ? new Decimal(x.actualLength) : 0),
                new Decimal(0),
              )
            : new Decimal(l.qtyActual ?? 0);
        received.set(l.itemId, (received.get(l.itemId) ?? new Decimal(0)).plus(total));
      }
    }
    const issuedByKind: Record<string, Map<string, Decimal>> = {
      TO_CUTTING: new Map(),
      SOLD: new Map(),
      OUTSIDE_MAKER: new Map(),
      BACK_TO_CUSTOMER: new Map(),
    };
    for (const doc of issues) {
      const kind = doc.fabricIssueKind ?? 'TO_CUTTING';
      for (const l of doc.lines) {
        if (!itemIds.includes(l.itemId)) continue;
        const total =
          l.rolls.length > 0
            ? l.rolls.reduce(
                (s, x) => s.plus(x.actualLength ? new Decimal(x.actualLength) : 0),
                new Decimal(0),
              )
            : new Decimal(l.qtyActual ?? 0);
        const m = issuedByKind[kind];
        m.set(l.itemId, (m.get(l.itemId) ?? new Decimal(0)).plus(total));
      }
    }
    const rolls = await this.rolls.findAvailableOfCustomer(itemIds, order.customerId);

    const lines = order.lines.map((l) => {
      const rec = received.get(l.itemId) ?? new Decimal(0);
      const toCutting = issuedByKind.TO_CUTTING.get(l.itemId) ?? new Decimal(0);
      const otherwise = ['SOLD', 'OUTSIDE_MAKER', 'BACK_TO_CUSTOMER'].reduce(
        (s, k) => s.plus(issuedByKind[k].get(l.itemId) ?? new Decimal(0)),
        new Decimal(0),
      );
      return {
        itemId: l.itemId,
        item: l.item,
        supplierColorNo: l.supplierColorNo,
        expectedMeters: l.expectedMeters,
        received: rec.toFixed(3),
        issuedToCutting: toCutting.toFixed(3),
        issuedOtherwise: otherwise.toFixed(3),
        remaining: rec.minus(toCutting).minus(otherwise).toFixed(3),
        remainingRolls: rolls
          .filter((r) => r.itemId === l.itemId)
          .map((r) => ({ id: r.id, code: r.code, remainingLength: r.remainingLength })),
      };
    });

    return { ...order, displayNo: formatSeriesNo(order.factory.seriesPrefix, order.number), lines };
  }

  async close(id: string) {
    const order = await this.load(id);
    await this.access.require('fabric_orders.manage', { factoryId: order.factoryId });
    return this.orders.close(id);
  }
}
