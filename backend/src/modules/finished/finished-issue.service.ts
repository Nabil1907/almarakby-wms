import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { cairoDate, cairoDateTime } from '../../common/cairo-time';
import { badRequest, notFound } from '../../common/errors';
import { sizeGridFor } from '../../common/size-grid';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { DocumentPdfService } from '../documents/document-pdf.service';
import { formatGlobalDocNo } from '../documents/numbering/global-numbering.service';
import { NumberingService } from '../documents/numbering/numbering.service';
import { parseCopies } from '../documents/print-copies';
import { GoodsNoteRepository } from '../goods-notes/goods-note.repository';
import { AccessService } from '../rbac/access.service';
import { OrdersService } from '../sales/orders.service';
import { buildSets } from '../sales/set-builder';
import { SettingsService } from '../settings/settings.service';
import { StockEngine } from '../stock/stock.engine';
import { docNoOf } from '../stock/stock-view';
import type {
  CreateFinishedIssueDto,
  FinishedIssueListQuery,
  ProposeBatchDto,
} from './finished-issue.dto';
import { FinishedIssueRepository } from './finished-issue.repository';
import { DocumentRepository } from '../documents/document.repository';
import { changedMeanwhile } from '../documents/lock-unchanged';
import { DocumentLineRepository } from '../documents/document-line.repository';
import { SalesOrderRepository } from '../sales/sales-order.repository';
import { ItemRepository } from '../catalog/item.repository';
import { BalanceRepository } from '../stock/balance.repository';
import { UserRepository } from '../users/user.repository';

/** الأولى، الثانية، … — falls back to a plain ordinal past 10th, which this factory's batch counts
 *  never realistically reach. */
const BATCH_ORDINALS = [
  'الأولى',
  'الثانية',
  'الثالثة',
  'الرابعة',
  'الخامسة',
  'السادسة',
  'السابعة',
  'الثامنة',
  'التاسعة',
  'العاشرة',
];

/** إذن صرف بضاعة: finished goods issued against a customer order, composed in sets (or an exact
 *  size breakdown) via the set builder. No confirm step — posts directly, like the receipt. */
@Injectable()
export class FinishedIssueService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly finishedIssues: FinishedIssueRepository,
    private readonly documents: DocumentRepository,
    private readonly docLines: DocumentLineRepository,
    private readonly goodsNotes: GoodsNoteRepository,
    private readonly orders: SalesOrderRepository,
    private readonly items: ItemRepository,
    private readonly balances: BalanceRepository,
    private readonly users: UserRepository,
    private readonly ctx: RequestContext,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly stock: StockEngine,
    private readonly documentPdf: DocumentPdfService,
    private readonly settings: SettingsService,
  ) {}

  async list(q: FinishedIssueListQuery) {
    const seen = await this.access.visible(['finished.issue', 'finished.view'], q.factoryId);
    const page = Number(q.page ?? 1);
    const { items, total } = await this.finishedIssues.findPage(q, seen, page);
    return { items: items.map((d) => ({ ...d, docNo: docNoOf(d) })), total, page, pageSize: 50 };
  }

  async get(id: string) {
    const doc = await this.load(id);
    await this.access.requireAny(['finished.issue', 'finished.view'], {
      factoryId: doc.factoryId,
      warehouseId: doc.warehouseId ?? undefined,
    });
    return { ...doc, docNo: docNoOf(doc) };
  }

  private async load(id: string) {
    const doc = await this.finishedIssues.findDetail(id);
    if (!doc) throw notFound('المستند غير موجود', 'Document not found');
    return doc;
  }

  /** Current stock per size for one style-color in one warehouse, and what the set builder proposes. */
  async proposeBatch(dto: ProposeBatchDto) {
    await this.access.require('finished.issue', { warehouseId: dto.warehouseId });
    const sizes = await this.items.findSizesOf([dto.itemId]);
    if (sizes.length === 0)
      throw badRequest(
        'NOT_A_STYLE_COLOR',
        'الصنف ده مش موديل له مقاسات',
        undefined,
        'This item has no size SKUs',
      );
    const qtyByItemId = await this.balances.sumOnHandByItem(
      sizes.map((s) => s.id),
      dto.warehouseId,
    );
    const stockBySize: Record<string, number> = {};
    const itemIdBySize: Record<string, string> = {};
    for (const s of sizes) {
      if (!s.size) continue;
      stockBySize[s.size] = qtyByItemId.get(s.id) ?? 0;
      itemIdBySize[s.size] = s.id;
    }
    const result = buildSets(stockBySize, dto.targetSets, { maxPerSize: dto.maxPerSize });
    const grid = sizeGridFor(sizes[0].base.category.code);
    return {
      stockBySize,
      itemIdBySize,
      // Every size of the grid, and any other the style has.
      sizes: [...new Set([...grid, ...Object.keys(stockBySize)])].sort(
        (a, b) => Number(a) - Number(b),
      ),
      ...result,
    };
  }

  async create(dto: CreateFinishedIssueDto) {
    const userId = this.ctx.requireUserId();
    await this.access.require('finished.issue', {
      factoryId: dto.factoryId,
      warehouseId: dto.warehouseId,
    });
    if (dto.lines.length === 0)
      throw badRequest(
        'NO_LINES',
        'لازم سطر واحد على الأقل',
        undefined,
        'At least one line is required',
      );

    const order = await this.orders.findWithLines(dto.salesOrderId);
    if (!order) throw notFound('الأوردر غير موجود', 'Order not found');
    if (['CLOSED', 'CANCELLED'].includes(order.status))
      throw badRequest('ORDER_CLOSED', 'الأوردر مقفول', undefined, 'The order is closed');

    const orderLineById = new Map(order.lines.map((l) => [l.id, l]));
    for (const line of dto.lines) {
      const ol = orderLineById.get(line.salesOrderLineId);
      if (!ol || ol.salesOrderId !== dto.salesOrderId || ol.itemId !== line.itemId)
        throw badRequest(
          'LINE_MISMATCH',
          'سطر الأوردر مش متطابق',
          undefined,
          'Order line does not match',
        );
      const pieces = Object.values(line.sizes).reduce((s, n) => s + Number(n), 0);
      if (pieces <= 0)
        throw badRequest(
          'NO_PIECES',
          'لازم كمية في مقاس واحد على الأقل',
          undefined,
          'At least one size must have pieces',
        );
      if (ol.unit === 'PIECES') {
        const remaining = linePieces(ol) - ol.piecesIssued;
        if (pieces > remaining)
          throw badRequest(
            'OVER_REMAINING',
            'الكمية أكبر من المتبقي في السطر',
            undefined,
            'Quantity exceeds what is left on this line',
          );
      } else {
        if (!line.sets || line.sets <= 0)
          throw badRequest(
            'SETS_REQUIRED',
            'لازم عدد الأطقم',
            undefined,
            'The number of sets is required',
          );
        const remaining = (ol.qtySets ?? 0) - ol.setsIssued;
        if (line.sets > remaining)
          throw badRequest(
            'OVER_REMAINING',
            'عدد الأطقم أكبر من المتبقي في السطر',
            undefined,
            'Sets exceed what is left on this line',
          );
      }
    }

    // Flatten every (styleColor, size) pair into one size-SKU lookup, then validate against stock.
    const parentIds = [...new Set(dto.lines.map((l) => l.itemId))];
    const sizeSkus = await this.items.findSizesOf(parentIds);
    const skuByParentSize = new Map(sizeSkus.map((s) => [`${s.parentItemId}:${s.size}`, s]));
    for (const s of sizeSkus) {
      if (s.base.category.code !== 'FINISHED')
        throw badRequest(
          'WRONG_CATEGORY',
          'الصنف مش من البضاعة الجاهزة',
          undefined,
          'Item is not a finished-goods item',
        );
    }

    const needed = new Map<string, number>();
    for (const line of dto.lines) {
      for (const [size, pieces] of Object.entries(line.sizes)) {
        if (!pieces) continue;
        const sku = skuByParentSize.get(`${line.itemId}:${size}`);
        if (!sku)
          throw badRequest(
            'SIZE_NOT_FOUND',
            'المقاس ده مش موجود لهذا الموديل',
            undefined,
            'This size does not exist for this style-color',
          );
        needed.set(sku.id, (needed.get(sku.id) ?? 0) + Number(pieces));
      }
    }
    const available = await this.balances.sumOnHandByItem([...needed.keys()], dto.warehouseId);
    for (const [itemId, qty] of needed) {
      if ((available.get(itemId) ?? 0) < qty)
        throw badRequest('INSUFFICIENT_STOCK', 'المخزون مش كفاية', undefined, 'Not enough stock');
    }

    const sortedItemIds = [...needed.keys()].sort((a, b) => a.localeCompare(b));

    // Exactly what each order line gained on this batch, so reverse() can undo it precisely without
    // re-deriving set weights from pieces (which isn't always invertible for a hand-edited batch).
    const orderLineDeltas: Record<string, { unit: string; sets?: number; pieces?: number }> = {};
    for (const line of dto.lines) {
      const ol = orderLineById.get(line.salesOrderLineId)!;
      const pieces = Object.values(line.sizes).reduce((s, n) => s + Number(n), 0);
      orderLineDeltas[ol.id] =
        ol.unit === 'PIECES' ? { unit: 'PIECES', pieces } : { unit: 'SETS', sets: line.sets! };
    }

    return this.tx.run(async () => {
      await this.orders.lockById(order.id);
      const now = await this.orders.findWithLines(order.id);
      const issuedOf = (o: typeof now) =>
        JSON.stringify([
          o?.status,
          ...(o?.lines ?? []).map((l) => `${l.id}:${l.setsIssued}:${l.piecesIssued}`).sort(),
        ]);
      if (issuedOf(now) !== issuedOf(order)) throw changedMeanwhile(now?.status);
      const { number, year } = await this.numbering.next(dto.factoryId, 'FINISHED_ISSUE');
      const doc = await this.documents.createPosted(
        {
          type: 'FINISHED_ISSUE',
          factoryId: dto.factoryId,
          year,
          number,
          warehouseId: dto.warehouseId,
          salesOrderId: dto.salesOrderId,
          customerId: order.customerId,
          recipientDocNo: dto.recipientDocNo ?? null,
          notes: dto.notes ?? null,
          // Internal bookkeeping for reverse(); FINISHED_ISSUE never uses the supplier-delivery field.
          supplierDeliveryNo: JSON.stringify(orderLineDeltas),
        },
        userId,
      );
      for (let i = 0; i < sortedItemIds.length; i++) {
        const itemId = sortedItemIds[i];
        const qty = new Decimal(needed.get(itemId)!);
        const line = await this.docLines.create({
          documentId: doc.id,
          lineNo: i + 1,
          itemId,
          qtyActual: qty.toString(),
        });
        await this.stock.consumeQty({
          documentId: doc.id,
          lineId: line.id,
          warehouseId: dto.warehouseId,
          itemId,
          qty,
          type: 'SALE',
          userId,
        });
      }

      for (const line of dto.lines) {
        const ol = orderLineById.get(line.salesOrderLineId)!;
        const pieces = Object.values(line.sizes).reduce((s, n) => s + Number(n), 0);
        await this.orders.setIssued(
          ol.id,
          ol.unit === 'PIECES'
            ? { piecesIssued: ol.piecesIssued + pieces }
            : { setsIssued: ol.setsIssued + line.sets! },
        );
      }
      const freshLines = await this.orders.findLines(dto.salesOrderId);
      const status = OrdersService.computeStatus(freshLines);
      await this.orders.setStatus(dto.salesOrderId, status);

      await this.audit.record({
        action: 'finished.issue',
        entityType: 'Document',
        entityId: doc.id,
        factoryId: dto.factoryId,
        before: null,
        after: {
          docNo: `${year}/${number}`,
          salesOrderId: dto.salesOrderId,
          lines: sortedItemIds.length,
        },
      });
      const full = await this.finishedIssues.getDetail(doc.id);
      return { ...full, docNo: docNoOf(full) };
    });
  }

  /** Refused once an invoice exists for this issue — and only the owner (finished.reverse) can reverse. */
  async reverse(id: string, reason: string) {
    const userId = this.ctx.requireUserId();
    const doc = await this.load(id);
    await this.access.require('finished.reverse', {
      factoryId: doc.factoryId,
      warehouseId: doc.warehouseId ?? undefined,
    });
    if (doc.status !== 'POSTED')
      throw badRequest(
        'CANNOT_REVERSE',
        'مينفعش تعكس المستند في حالته الحالية',
        undefined,
        'Cannot reverse a document in its current state',
      );
    if (doc.invoice && doc.invoice.status !== 'CANCELLED')
      throw badRequest(
        'ALREADY_INVOICED',
        'مينفعش تعكس إذن اتعمله فاتورة',
        undefined,
        'Cannot reverse an issue that already has an invoice',
      );

    return this.tx.run(async () => {
      await this.documents.lockById(id);
      if (await this.goodsNotes.hasLiveReturn(id))
        throw badRequest(
          'HAS_RETURN',
          'العميل رجّع من الإذن ده، مينفعش يتعكس',
          undefined,
          'Goods of this issue were returned by the customer: it cannot be reversed',
        );
      const { number, year } = await this.numbering.next(doc.factoryId, 'REVERSAL');
      const rev = await this.documents.createReversal(doc, {
        year,
        number,
        reason,
        byUserId: userId,
      });
      await this.stock.reverse({ originalDocumentId: doc.id, reversalDocumentId: rev.id, userId });
      const after = await this.documents.setStatus(id, 'REVERSED');

      if (doc.salesOrderId && doc.supplierDeliveryNo) {
        const deltas = JSON.parse(doc.supplierDeliveryNo) as Record<
          string,
          { unit: string; sets?: number; pieces?: number }
        >;
        for (const [orderLineId, delta] of Object.entries(deltas)) {
          const ol = await this.orders.findLine(orderLineId);
          if (!ol) continue;
          await this.orders.setIssued(
            orderLineId,
            delta.unit === 'PIECES'
              ? { piecesIssued: Math.max(0, ol.piecesIssued - (delta.pieces ?? 0)) }
              : { setsIssued: Math.max(0, ol.setsIssued - (delta.sets ?? 0)) },
          );
        }
        const freshLines = await this.orders.findLines(doc.salesOrderId);
        const status = OrdersService.computeStatus(freshLines);
        await this.orders.setStatus(doc.salesOrderId, status);
      }

      await this.audit.record({
        action: 'finished.issue.reverse',
        entityType: 'Document',
        entityId: id,
        factoryId: doc.factoryId,
        before: { status: doc.status },
        after: { status: after.status, reversalDocumentId: rev.id, reason },
      });
      return after;
    });
  }

  async pdf(id: string): Promise<Buffer> {
    const doc = await this.load(id);
    await this.access.requireAny(['finished.issue', 'finished.view'], {
      factoryId: doc.factoryId,
      warehouseId: doc.warehouseId ?? undefined,
    });
    const settings = await this.settings.getAll();
    const printedBy = await this.users.findArabicName(this.ctx.requireUserId());

    const batchIndex = (await this.finishedIssues.findIdsOfOrder(doc.salesOrderId)).indexOf(id);
    const batch = BATCH_ORDINALS[batchIndex] ?? `الدفعة رقم ${batchIndex + 1}`;

    const deltas = doc.supplierDeliveryNo
      ? (JSON.parse(doc.supplierDeliveryNo) as Record<
          string,
          { unit: string; sets?: number; pieces?: number }
        >)
      : {};
    const thisSets = Object.values(deltas)
      .filter((d) => d.unit === 'SETS')
      .reduce((s, d) => s + (d.sets ?? 0), 0);
    const thisPieces = Object.values(deltas)
      .filter((d) => d.unit === 'PIECES')
      .reduce((s, d) => s + (d.pieces ?? 0), 0);
    const sets =
      thisSets > 0 ? `${thisSets} طقم` : thisPieces > 0 ? `${thisPieces} قطعة` : undefined;

    const orderLines = await this.orders.findLinesByIds(Object.keys(deltas));
    const remainingParts = orderLines.map((ol) =>
      ol.unit === 'SETS'
        ? `${Math.max(0, (ol.qtySets ?? 0) - ol.setsIssued)} طقم`
        : `${Math.max(0, linePieces(ol) - ol.piecesIssued)} قطعة`,
    );
    const remaining = remainingParts.length ? remainingParts.join('، ') : undefined;

    const byParent = new Map<string, typeof doc.lines>();
    for (const l of doc.lines) {
      const parentId = l.item.parentItemId ?? l.item.id;
      const arr = byParent.get(parentId) ?? [];
      arr.push(l);
      byParent.set(parentId, arr);
    }
    const lines = [...byParent.values()].map((ls) => {
      const parent = ls[0].item.parentItem ?? ls[0].item;
      const bySize: Record<string, number> = {};
      for (const l of ls)
        if (l.item.size)
          bySize[l.item.size] = (bySize[l.item.size] ?? 0) + Number(l.qtyActual ?? 0);
      return {
        itemName: parent.base.nameAr,
        colorName: ls[0].item.parentItem?.variantNameAr ?? ls[0].item.variantNameAr,
        code: parent.code,
        bySize,
      };
    });
    const sizes = [...sizeGridFor(doc.lines[0]?.item.base.category.code ?? 'FINISHED')];

    return this.documentPdf.renderFinishedIssue({
      company: {
        legalNameAr: settings['company.legalNameAr'],
        addressAr: doc.factory.addressAr ?? doc.factory.nameAr,
      },
      printedBy: printedBy ?? '',
      printedAt: cairoDateTime(new Date()),
      copies: parseCopies(settings['print.copies.ISSUE']),
      sizes,
      doc: {
        number: docNoOf(doc) ?? '—',
        paperSerialNo: doc.paperSerialNo,
        date: cairoDate(doc.createdAt),
        customer: doc.salesOrder!.customer.nameAr,
        orderNo: formatGlobalDocNo('O', doc.salesOrder!.year, doc.salesOrder!.number),
        batch,
        sets,
        warehouse: doc.warehouse!.nameAr,
        invoiceNo:
          doc.invoice && doc.invoice.status !== 'CANCELLED'
            ? formatGlobalDocNo('I', doc.invoice.year, doc.invoice.number)
            : undefined,
        remaining,
        issuedBy: doc.createdBy.fullNameAr,
        receivedBy: undefined,
      },
      lines,
    });
  }
}

function linePieces(l: { unit: string; qtyPiecesBySize: unknown }): number {
  return Object.values((l.qtyPiecesBySize as Record<string, number>) ?? {}).reduce(
    (s, n) => s + Number(n),
    0,
  );
}
