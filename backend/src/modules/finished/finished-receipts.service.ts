import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { cairoDate, cairoDateTime } from '../../common/cairo-time';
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
import {
  FinishedReceiptRepository,
  type FinishedReceiptDetail,
} from './finished-receipt.repository';
import { DocumentRepository } from '../documents/document.repository';
import { lockUnchanged } from '../documents/lock-unchanged';
import { DocumentLineRepository } from '../documents/document-line.repository';
import { ItemRepository } from '../catalog/item.repository';
import { WarehouseRepository } from '../structure/warehouse.repository';
import { UserRepository } from '../users/user.repository';
import { ProductionStoreLink } from '../production/production-store-link.service';
import { SeriesRepository } from './series.repository';

/** Its own number, and the series' as it is written on the cards (`S1`). */
const withNumbers = <D extends FinishedReceiptDetail>(d: D) => ({
  ...d,
  docNo: docNoOf(d),
  series: d.series && {
    ...d.series,
    displayNo: formatSeriesNo(d.series.factory.seriesPrefix, d.series.no),
  },
});

/** إذن استلام بضاعة: finished goods received from production, against a cutting series. No
 *  confirm step — the custodian signs alone on paper, so create() posts directly. */
@Injectable()
export class FinishedReceiptsService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly finishedReceipts: FinishedReceiptRepository,
    private readonly seriesRows: SeriesRepository,
    private readonly documents: DocumentRepository,
    private readonly docLines: DocumentLineRepository,
    private readonly items: ItemRepository,
    private readonly warehouses: WarehouseRepository,
    private readonly users: UserRepository,
    private readonly ctx: RequestContext,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly stock: StockEngine,
    private readonly documentPdf: DocumentPdfService,
    private readonly settings: SettingsService,
    private readonly production: ProductionStoreLink,
  ) {}

  async list(q: FinishedReceiptListQuery) {
    const seen = await this.access.visible(['finished.receive'], q.factoryId);
    const page = Number(q.page ?? 1);
    const { items, total } = await this.finishedReceipts.findPage(q, seen, page);
    return { items: items.map(withNumbers), total, page, pageSize: 50 };
  }

  async get(id: string) {
    const doc = await this.load(id);
    await this.access.require('finished.receive', {
      factoryId: doc.factoryId,
      warehouseId: doc.warehouseId ?? undefined,
    });
    return withNumbers(doc);
  }

  private async load(id: string) {
    const doc = await this.finishedReceipts.findDetail(id);
    if (!doc) throw notFound('المستند غير موجود', 'Document not found');
    return doc;
  }

  /**
   * The direct way, for models that production does not follow. `counted` are suits the storekeeper counted in a
   * hand-over from dressing: they are in production by definition, and whoever calls holds their series.
   */
  async create(dto: CreateFinishedReceiptDto, from: 'direct' | 'counted' = 'direct') {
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

    const series = await this.seriesRows.findById(dto.seriesId);
    if (!series || series.factoryId !== dto.factoryId)
      throw badRequest(
        'SERIES_NOT_FOUND',
        'السري غير موجود في هذا المصنع',
        undefined,
        'Series not found in this factory',
      );
    if (series.isClosed)
      throw badRequest('SERIES_CLOSED', 'السري مقفول', undefined, 'This series is closed');

    const items = await this.items.findByIdsWithCategory(dto.lines.map((l) => l.itemId));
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
      if (from === 'direct')
        await this.production.assertNotStarted(
          dto.seriesId,
          items.map((i) => i.parentItemId!),
        );
      const { number, year } = await this.numbering.next(dto.factoryId, 'FINISHED_RECEIPT');
      const doc = await this.documents.createPosted(
        {
          type: 'FINISHED_RECEIPT',
          factoryId: dto.factoryId,
          warehouseId: dto.warehouseId,
          seriesId: dto.seriesId,
          year,
          number,
          paperSerialNo: dto.paperSerialNo ?? null,
          notes: dto.notes ?? null,
        },
        userId,
      );
      for (let i = 0; i < sorted.length; i++) {
        const row = sorted[i];
        const qty = new Decimal(row.qty);
        const line = await this.docLines.create({
          documentId: doc.id,
          lineNo: i + 1,
          itemId: row.itemId,
          qtyActual: row.qty,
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
      const full = await this.finishedReceipts.getDetail(doc.id);
      return withNumbers(full);
    });
  }

  /** Reversal: refused by StockEngine.reverse itself if any size SKU piece has already been issued. */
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
    return this.tx.run(async () => {
      await lockUnchanged(this.documents, doc);
      const { number, year } = await this.numbering.next(doc.factoryId, 'REVERSAL');
      const rev = await this.documents.createReversal(doc, {
        year,
        number,
        reason,
        byUserId: userId,
      });
      await this.stock.reverse({ originalDocumentId: doc.id, reversalDocumentId: rev.id, userId });
      await this.production.takeBack(doc.id, doc.seriesId, reason);
      const after = await this.documents.setStatus(id, 'REVERSED');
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
    const printedBy = await this.users.findArabicName(this.ctx.requireUserId());
    const source = (await this.warehouses.findWipOfFactory(doc.factoryId))?.nameAr ?? '';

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
      printedBy: printedBy ?? '',
      printedAt: cairoDateTime(new Date()),
      copies: parseCopies(settings['print.copies.FINISHED_RECEIPT']),
      sizes,
      doc: {
        number: docNoOf(doc) ?? '—',
        paperSerialNo: doc.paperSerialNo,
        date: cairoDate(doc.createdAt),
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
