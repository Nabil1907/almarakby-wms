import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { badRequest, notFound } from '../../common/errors';
import { formatSeriesNo } from '../../common/document-number';
import { sizeGridFor } from '../../common/size-grid';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { DocumentPdfService } from '../documents/document-pdf.service';
import { NumberingService } from '../documents/numbering/numbering.service';
import { parseCopies } from '../documents/print-copies';
import { AccessService } from '../rbac/access.service';
import { SettingsService } from '../settings/settings.service';
import { StockEngine } from '../stock/stock.engine';
import { docNoOf } from '../stock/stock-view';
import type { CreateFinishedReceiptDto, FinishedReceiptListQuery } from './finished-receipts.dto';

const INCLUDE = {
  factory: true,
  warehouse: true,
  series: { include: { factory: true } },
  createdBy: { select: { id: true, fullNameAr: true, fullNameEn: true } },
  lines: {
    include: {
      item: {
        include: { base: { include: { category: true } }, parentItem: { include: { base: true } } },
      },
    },
  },
} as const;

/** إذن استلام بضاعة: finished goods received from production, against a cutting series. No
 *  confirm step — the custodian signs alone on paper, so create() posts directly. */
@Injectable()
export class FinishedReceiptsService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly ctx: RequestContext,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly stock: StockEngine,
    private readonly documentPdf: DocumentPdfService,
    private readonly settings: SettingsService,
  ) {}

  async list(q: FinishedReceiptListQuery) {
    await this.access.require(
      'finished.receive',
      q.factoryId ? { factoryId: q.factoryId } : undefined,
    );
    const page = Number(q.page ?? 1);
    const where = {
      type: 'FINISHED_RECEIPT' as const,
      ...(q.factoryId ? { factoryId: q.factoryId } : {}),
      ...(q.seriesId ? { seriesId: q.seriesId } : {}),
    };
    const [items, total] = await Promise.all([
      this.tx.client.document.findMany({
        where,
        include: INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * 50,
        take: 50,
      }),
      this.tx.client.document.count({ where }),
    ]);
    return { items: items.map((d) => ({ ...d, docNo: docNoOf(d) })), total, page, pageSize: 50 };
  }

  async get(id: string) {
    const doc = await this.load(id);
    await this.access.require('finished.receive', {
      factoryId: doc.factoryId,
      warehouseId: doc.warehouseId ?? undefined,
    });
    return { ...doc, docNo: docNoOf(doc) };
  }

  private async load(id: string) {
    const doc = await this.tx.client.document.findUnique({ where: { id }, include: INCLUDE });
    if (!doc || doc.type !== 'FINISHED_RECEIPT')
      throw notFound('المستند غير موجود', 'Document not found');
    return doc;
  }

  async create(dto: CreateFinishedReceiptDto) {
    const userId = this.ctx.requireUserId();
    await this.access.require('finished.receive', {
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

    const series = await this.tx.client.series.findUnique({ where: { id: dto.seriesId } });
    if (!series || series.factoryId !== dto.factoryId)
      throw badRequest(
        'SERIES_NOT_FOUND',
        'السري غير موجود في هذا المصنع',
        undefined,
        'Series not found in this factory',
      );
    if (series.isClosed)
      throw badRequest('SERIES_CLOSED', 'السري مقفول', undefined, 'This series is closed');

    const items = await this.tx.client.item.findMany({
      where: { id: { in: dto.lines.map((l) => l.itemId) } },
      include: { base: { include: { category: true } } },
    });
    const itemById = new Map(items.map((i) => [i.id, i]));
    for (const line of dto.lines) {
      const item = itemById.get(line.itemId);
      if (!item) throw badRequest('ITEM_NOT_FOUND', 'الصنف غير موجود', undefined, 'Item not found');
      if (item.base.category.code !== 'FINISHED')
        throw badRequest(
          'WRONG_CATEGORY',
          'الصنف مش من البضاعة الجاهزة',
          undefined,
          'Item is not a finished-goods item',
        );
      if (!item.parentItemId || !item.size)
        throw badRequest(
          'NOT_A_SIZE_SKU',
          'لازم تختار مقاس، مش الموديل نفسه',
          undefined,
          'Pick a size SKU, not the style-color parent',
        );
    }
    const sorted = [...dto.lines].sort((a, b) => a.itemId.localeCompare(b.itemId));

    return this.tx.run(async () => {
      const { number, year } = await this.numbering.next(dto.factoryId, 'FINISHED_RECEIPT');
      const doc = await this.tx.client.document.create({
        data: {
          type: 'FINISHED_RECEIPT',
          factoryId: dto.factoryId,
          warehouseId: dto.warehouseId,
          seriesId: dto.seriesId,
          year,
          number,
          status: 'POSTED',
          paperSerialNo: dto.paperSerialNo ?? null,
          notes: dto.notes ?? null,
          createdById: userId,
          postedAt: new Date(),
          postedById: userId,
        },
      });
      for (let i = 0; i < sorted.length; i++) {
        const row = sorted[i];
        const qty = new Decimal(row.qty);
        const line = await this.tx.client.documentLine.create({
          data: { documentId: doc.id, lineNo: i + 1, itemId: row.itemId, qtyActual: row.qty },
        });
        await this.stock.receiveQty({
          documentId: doc.id,
          lineId: line.id,
          warehouseId: dto.warehouseId,
          itemId: row.itemId,
          qty,
          userId,
        });
      }
      await this.audit.record({
        action: 'finished.receive',
        entityType: 'Document',
        entityId: doc.id,
        factoryId: dto.factoryId,
        before: null,
        after: { docNo: `${year}/${number}`, seriesId: dto.seriesId, lines: sorted.length },
      });
      const full = await this.tx.client.document.findUniqueOrThrow({
        where: { id: doc.id },
        include: INCLUDE,
      });
      return { ...full, docNo: docNoOf(full) };
    });
  }

  /** Reversal: refused by StockEngine.reverse itself if any size SKU piece has already been issued. */
  async reverse(id: string, reason: string) {
    const userId = this.ctx.requireUserId();
    const doc = await this.load(id);
    await this.access.require('receipts.reverse', {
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
    return this.tx.run(async () => {
      const { number, year } = await this.numbering.next(doc.factoryId, 'REVERSAL');
      const rev = await this.tx.client.document.create({
        data: {
          type: 'REVERSAL',
          factoryId: doc.factoryId,
          warehouseId: doc.warehouseId,
          reversesDocumentId: doc.id,
          reason,
          status: 'POSTED',
          year,
          number,
          createdById: userId,
          postedAt: new Date(),
          postedById: userId,
        },
      });
      await this.stock.reverse({ originalDocumentId: doc.id, reversalDocumentId: rev.id, userId });
      const after = await this.tx.client.document.update({
        where: { id },
        data: { status: 'REVERSED' },
      });
      await this.audit.record({
        action: 'receipts.reverse',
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
    await this.access.require('finished.receive', {
      factoryId: doc.factoryId,
      warehouseId: doc.warehouseId ?? undefined,
    });
    const settings = await this.settings.getAll();
    const printer = await this.tx.client.user.findUnique({
      where: { id: this.ctx.requireUserId() },
      select: { fullNameAr: true },
    });
    const source =
      (
        await this.tx.client.warehouse.findFirst({
          where: { factoryId: doc.factoryId, kind: 'WIP' },
        })
      )?.nameAr ?? '';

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

    return this.documentPdf.renderFinishedReceipt({
      company: {
        legalNameAr: settings['company.legalNameAr'],
        addressAr: doc.factory.addressAr ?? doc.factory.nameAr,
      },
      printedBy: printer?.fullNameAr ?? '',
      printedAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
      copies: parseCopies(settings['print.copies.FINISHED_RECEIPT']),
      sizes,
      doc: {
        number: docNoOf(doc) ?? '—',
        paperSerialNo: doc.paperSerialNo,
        date: doc.createdAt.toISOString().slice(0, 10),
        source,
        seriesNo: doc.series ? formatSeriesNo(doc.series.factory.seriesPrefix, doc.series.no) : '',
        warehouse: doc.warehouse!.nameAr,
        deliveredBy: undefined,
        receivedBy: doc.createdBy.fullNameAr,
        approvedBy: undefined,
        notes: doc.notes,
      },
      lines,
    });
  }
}
