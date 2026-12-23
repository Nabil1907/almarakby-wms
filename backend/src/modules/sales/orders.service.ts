import { Injectable } from '@nestjs/common';
import { badRequest, notFound } from '../../common/errors';
import { formatGlobalDocNo } from '../documents/numbering/global-numbering.service';
import { GlobalNumberingService } from '../documents/numbering/global-numbering.service';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { AccessService } from '../rbac/access.service';
import type {
  CloseOrderDto,
  CreateOrderDto,
  OrderLineDto,
  OrderListQuery,
  UpdateOrderDto,
} from './orders.dto';

const INCLUDE = {
  customer: true,
  createdBy: { select: { id: true, fullNameAr: true, fullNameEn: true } },
  lines: { include: { item: { include: { base: true } } }, orderBy: { lineNo: 'asc' as const } },
  issues: true,
  invoices: true,
};

function linePieces(l: Pick<OrderLineDto, 'unit' | 'qtySets' | 'qtyPiecesBySize'>): number | null {
  if (l.unit === 'PIECES')
    return Object.values(l.qtyPiecesBySize ?? {}).reduce((s: number, n) => s + Number(n), 0);
  return null;
}

function statusOf(
  lines: {
    unit: string;
    qtySets: number | null;
    qtyPiecesBySize: unknown;
    setsIssued: number;
    piecesIssued: number;
  }[],
): string {
  if (lines.length === 0) return 'OPEN';
  const fully = lines.every((l) =>
    l.unit === 'SETS'
      ? l.setsIssued >= (l.qtySets ?? 0)
      : l.piecesIssued >=
        Object.values((l.qtyPiecesBySize as Record<string, number>) ?? {}).reduce(
          (s, n) => s + Number(n),
          0,
        ),
  );
  if (fully) return 'FULFILLED';
  const anyIssued = lines.some((l) => l.setsIssued > 0 || l.piecesIssued > 0);
  return anyIssued ? 'PARTIAL' : 'OPEN';
}

/** أوردر العميل: counted in sets of a style-color (middle sizes run out with the edges, see the set
 *  builder), or in an exact size breakdown. The order IS the approval — no separate step. */
@Injectable()
export class OrdersService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly ctx: RequestContext,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly numbering: GlobalNumberingService,
  ) {}

  async list(q: OrderListQuery) {
    await this.access.require('orders.create');
    const page = Number(q.page ?? 1);
    const where = {
      ...(q.customerId ? { customerId: q.customerId } : {}),
      ...(q.status ? { status: q.status } : {}),
    };
    const [items, total] = await Promise.all([
      this.tx.client.salesOrder.findMany({
        where,
        include: INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * 50,
        take: 50,
      }),
      this.tx.client.salesOrder.count({ where }),
    ]);
    return {
      items: items.map((o) => ({ ...o, docNo: formatGlobalDocNo('O', o.year, o.number) })),
      total,
      page,
      pageSize: 50,
    };
  }

  async get(id: string) {
    const order = await this.load(id);
    await this.access.require('orders.create');
    return { ...order, docNo: formatGlobalDocNo('O', order.year, order.number) };
  }

  private async load(id: string) {
    const order = await this.tx.client.salesOrder.findUnique({ where: { id }, include: INCLUDE });
    if (!order) throw notFound('الأوردر غير موجود', 'Order not found');
    return order;
  }

  private validateLines(lines: OrderLineDto[]) {
    if (lines.length === 0)
      throw badRequest(
        'NO_LINES',
        'لازم سطر واحد على الأقل',
        undefined,
        'At least one line is required',
      );
    for (const l of lines) {
      if (l.unit === 'SETS' && !l.qtySets)
        throw badRequest(
          'QTY_REQUIRED',
          'لازم عدد الأطقم',
          undefined,
          'The number of sets is required',
        );
      if (l.unit === 'PIECES' && !linePieces(l))
        throw badRequest(
          'QTY_REQUIRED',
          'لازم توزيع المقاسات',
          undefined,
          'The size breakdown is required',
        );
    }
  }

  async create(dto: CreateOrderDto) {
    const userId = this.ctx.requireUserId();
    await this.access.require('orders.create');
    this.validateLines(dto.lines);
    return this.tx.run(async () => {
      const { number, year } = await this.numbering.next('ORDER');
      const order = await this.tx.client.salesOrder.create({
        data: {
          year,
          number,
          customerId: dto.customerId,
          notes: dto.notes ?? null,
          status: 'OPEN',
          createdById: userId,
        },
      });
      await this.tx.client.salesOrderLine.createMany({
        data: dto.lines.map((l, i) => ({
          salesOrderId: order.id,
          lineNo: i + 1,
          itemId: l.itemId,
          unit: l.unit,
          qtySets: l.unit === 'SETS' ? l.qtySets : null,
          qtyPiecesBySize: l.unit === 'PIECES' ? l.qtyPiecesBySize : undefined,
          note: l.note ?? null,
        })),
      });
      await this.audit.record({
        action: 'orders.create',
        entityType: 'SalesOrder',
        entityId: order.id,
        before: null,
        after: { docNo: formatGlobalDocNo('O', year, number), lines: dto.lines.length },
      });
      return this.tx.client.salesOrder.findUniqueOrThrow({
        where: { id: order.id },
        include: INCLUDE,
      });
    });
  }

  async update(id: string, dto: UpdateOrderDto) {
    const order = await this.load(id);
    await this.access.require('orders.create');
    if (['CLOSED', 'CANCELLED'].includes(order.status))
      throw badRequest('ORDER_CLOSED', 'الأوردر مقفول', undefined, 'The order is closed');
    this.validateLines(dto.lines);
    return this.tx.run(async () => {
      // A line can't drop below what was already issued: match the new set of lines back to the
      // existing ones by item, and refuse if an issued item is dropped or reduced below its issued count.
      for (const existing of order.lines) {
        const replacement = dto.lines.find((l) => l.itemId === existing.itemId);
        const issuedSets = existing.setsIssued;
        const issuedPieces = existing.piecesIssued;
        if (!replacement) {
          if (issuedSets > 0 || issuedPieces > 0)
            throw badRequest(
              'BELOW_ISSUED',
              'مينفعش تشيل سطر اتصرف منه حاجة',
              undefined,
              'Cannot remove a line that already had an issue',
            );
          continue;
        }
        if (replacement.unit === 'SETS' && (replacement.qtySets ?? 0) < issuedSets)
          throw badRequest(
            'BELOW_ISSUED',
            'عدد الأطقم أقل من اللي اتصرف',
            undefined,
            'Cannot set the quantity below what was already issued',
          );
        if (replacement.unit === 'PIECES' && (linePieces(replacement) ?? 0) < issuedPieces)
          throw badRequest(
            'BELOW_ISSUED',
            'الكمية أقل من اللي اتصرف',
            undefined,
            'Cannot set the quantity below what was already issued',
          );
      }
      await this.tx.client.salesOrderLine.deleteMany({
        where: { salesOrderId: id, itemId: { notIn: dto.lines.map((l) => l.itemId) } },
      });
      for (let i = 0; i < dto.lines.length; i++) {
        const l = dto.lines[i];
        const existing = order.lines.find((e) => e.itemId === l.itemId);
        await this.tx.client.salesOrderLine.upsert({
          where: { salesOrderId_lineNo: { salesOrderId: id, lineNo: existing?.lineNo ?? i + 1 } },
          update: {
            itemId: l.itemId,
            unit: l.unit,
            qtySets: l.unit === 'SETS' ? l.qtySets : null,
            qtyPiecesBySize: l.unit === 'PIECES' ? l.qtyPiecesBySize : undefined,
            note: l.note ?? null,
          },
          create: {
            salesOrderId: id,
            lineNo: existing?.lineNo ?? i + 1,
            itemId: l.itemId,
            unit: l.unit,
            qtySets: l.unit === 'SETS' ? l.qtySets : null,
            qtyPiecesBySize: l.unit === 'PIECES' ? l.qtyPiecesBySize : undefined,
            note: l.note ?? null,
          },
        });
      }
      await this.tx.client.salesOrder.update({
        where: { id },
        data: { customerId: dto.customerId, notes: dto.notes ?? null },
      });
      await this.audit.record({
        action: 'orders.create',
        entityType: 'SalesOrder',
        entityId: id,
        before: { lines: order.lines.length },
        after: { lines: dto.lines.length },
      });
      return this.tx.client.salesOrder.findUniqueOrThrow({ where: { id }, include: INCLUDE });
    });
  }

  async close(id: string, dto: CloseOrderDto) {
    const order = await this.load(id);
    await this.access.require('orders.close');
    if (['CLOSED', 'CANCELLED'].includes(order.status))
      throw badRequest(
        'ALREADY_CLOSED',
        'الأوردر مقفول بالفعل',
        undefined,
        'The order is already closed',
      );
    return this.tx.run(async () => {
      const after = await this.tx.client.salesOrder.update({
        where: { id },
        data: {
          status: 'CLOSED',
          notes: order.notes ? `${order.notes}\n${dto.reason}` : dto.reason,
        },
      });
      await this.audit.record({
        action: 'orders.close',
        entityType: 'SalesOrder',
        entityId: id,
        before: { status: order.status },
        after: { status: 'CLOSED', reason: dto.reason },
      });
      return after;
    });
  }

  async cancel(id: string) {
    const order = await this.load(id);
    await this.access.require('orders.close');
    const anyIssued = order.lines.some((l) => l.setsIssued > 0 || l.piecesIssued > 0);
    if (anyIssued)
      throw badRequest(
        'ALREADY_ISSUED',
        'مينفعش تلغي أوردر اتصرف منه حاجة',
        undefined,
        'Cannot cancel an order that already had an issue',
      );
    return this.tx.run(async () => {
      const after = await this.tx.client.salesOrder.update({
        where: { id },
        data: { status: 'CANCELLED' },
      });
      await this.audit.record({
        action: 'orders.close',
        entityType: 'SalesOrder',
        entityId: id,
        before: { status: order.status },
        after: { status: 'CANCELLED' },
      });
      return after;
    });
  }

  /** Called by the issue service after posting a batch, inside the same transaction. */
  static computeStatus = statusOf;
}
