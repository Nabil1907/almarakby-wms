import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { cairoDate } from '../../common/cairo-time';
import { formatSeriesNo } from '../../common/document-number';
import { badRequest, notFound } from '../../common/errors';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { NumberingService } from '../documents/numbering/numbering.service';
import { AccessService } from '../rbac/access.service';
import { StockEngine } from '../stock/stock.engine';
import { docNoOf } from '../stock/stock-view';
import type { CreateCuttingReturnDto, CuttingReturnListQuery } from './cutting-return.dto';
import { CuttingReturnRepository } from './cutting-return.repository';
import { DocumentRepository } from '../documents/document.repository';
import { itemCell, movedQty, qtyCell, SimplePaperService } from '../documents/simple-paper.service';
import { lockUnchanged } from '../documents/lock-unchanged';
import { DocumentLineRepository } from '../documents/document-line.repository';
import { SeriesService } from '../finished/series.service';
import { WarehouseRepository } from '../structure/warehouse.repository';
import { SeriesRepository } from '../finished/series.repository';

/** رجوع بواقي من القص: fabric leftovers back from the cutting floor to the fabric store, against
 *  the series they were cut for (Sprint 6, section 4). Posts directly — no approval step. */
@Injectable()
export class CuttingReturnService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly cuttingReturns: CuttingReturnRepository,
    private readonly documents: DocumentRepository,
    private readonly docLines: DocumentLineRepository,
    private readonly seriesRows: SeriesRepository,
    private readonly warehouses: WarehouseRepository,
    private readonly series: SeriesService,
    private readonly ctx: RequestContext,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly stock: StockEngine,
    private readonly papers: SimplePaperService,
  ) {}

  async list(q: CuttingReturnListQuery) {
    const seen = await this.access.visible(['fabric.return_from_cutting'], q.factoryId);
    const page = Number(q.page ?? 1);
    const { items, total } = await this.cuttingReturns.findPage(q, seen, page);
    return { items: items.map((d) => ({ ...d, docNo: docNoOf(d) })), total, page, pageSize: 50 };
  }

  async get(id: string) {
    const doc = await this.load(id);
    await this.access.require('fabric.return_from_cutting', {
      factoryId: doc.factoryId,
      warehouseId: doc.warehouseId ?? undefined,
    });
    return { ...doc, docNo: docNoOf(doc) };
  }

  async pdf(id: string) {
    const doc = await this.get(id);
    const { series } = doc;
    const rolls = await this.cuttingReturns.findNewRolls(id);
    return this.papers.print({
      audit: { action: 'cutting_returns.print', entityType: 'Document', entityId: id },
      factory: doc.factory,
      copies: 'print.copies.FABRIC_ISSUE',
      doc: {
        titleAr: 'إذن رجوع من القص',
        titleEn: 'Cutting Return Note',
        number: doc.docNo ?? '—',
        facts: [
          { label: 'التاريخ', value: cairoDate(doc.createdAt) },
          { label: 'المخزن', value: doc.warehouse!.nameAr },
          ...(series
            ? [{ label: 'السري', value: formatSeriesNo(series.factory.seriesPrefix, series.no) }]
            : []),
          ...(doc.status === 'REVERSED' ? [{ label: 'الحالة', value: 'معكوس' }] : []),
        ],
        signs: [
          { who: 'مسؤول القص' },
          { who: 'أمين المخزن', name: doc.createdBy.fullNameAr },
          { who: 'اعتماد' },
        ],
        notes: doc.notes,
      },
      columns: [
        { ar: 'الصنف', en: 'Item' },
        { ar: 'الأتواب', en: 'Rolls' },
        { ar: 'الكمية', en: 'Quantity' },
      ],
      rows: doc.lines.map((l) => [
        itemCell(l.item),
        {
          text:
            rolls
              .filter((r) => r.lineId === l.id)
              .map((r) => r.code)
              .join(' / ') || '—',
        },
        qtyCell(movedQty(l), l.item.base.stockUnit.nameAr),
      ]),
    });
  }

  private async load(id: string) {
    const doc = await this.cuttingReturns.findDetail(id);
    if (!doc) throw notFound('المستند غير موجود', 'Document not found');
    return doc;
  }

  async create(dto: CreateCuttingReturnDto) {
    const userId = this.ctx.requireUserId();
    await this.access.require('fabric.return_from_cutting', {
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
    for (const itemId of new Set(dto.lines.map((l) => l.itemId))) {
      const back = dto.lines
        .filter((l) => l.itemId === itemId)
        .flatMap((l) => (l.rolls?.length ? l.rolls.map((r) => r.actualLength) : [l.qty ?? 0]))
        .reduce<Decimal>((s, x) => s.plus(x), new Decimal(0));
      await this.series.assertOnFloor(dto.seriesId, itemId, back.toNumber());
    }
    const ownerOf = await this.ownersOnFloor(dto.seriesId, dto.warehouseId, series.customerId);

    return this.tx.run(async () => {
      const costOf = await this.costOnFloor(dto.seriesId);
      const { number, year } = await this.numbering.next(dto.factoryId, 'CUTTING_RETURN');
      const doc = await this.documents.createPosted(
        {
          type: 'CUTTING_RETURN',
          factoryId: dto.factoryId,
          warehouseId: dto.warehouseId,
          seriesId: dto.seriesId,
          notes: dto.notes ?? null,
          year,
          number,
        },
        userId,
      );
      for (let i = 0; i < dto.lines.length; i++) {
        const l = dto.lines[i];
        const line = await this.docLines.create({
          documentId: doc.id,
          lineNo: i + 1,
          itemId: l.itemId,
        });
        const cost = ownerOf(l.itemId) ? null : costOf(l.itemId);
        if (l.rolls?.length) {
          const rolls = await this.stock.receiveRolls({
            documentId: doc.id,
            lineId: line.id,
            warehouseId: dto.warehouseId,
            itemId: l.itemId,
            ownerCustomerId: ownerOf(l.itemId),
            rolls: l.rolls.map((r) => ({
              lot: r.lot,
              actualLength: new Decimal(r.actualLength),
              ...cost,
            })),
            userId,
          });
          await this.docLines.setActualQty(
            line.id,
            rolls.reduce((s, r) => s.plus(r.originalLength), new Decimal(0)).toString(),
          );
        } else if (l.qty) {
          await this.stock.receiveQty({
            documentId: doc.id,
            lineId: line.id,
            warehouseId: dto.warehouseId,
            itemId: l.itemId,
            ownerCustomerId: ownerOf(l.itemId),
            qty: new Decimal(l.qty),
            unitCostEgp: cost?.unitCostEgp,
            userId,
          });
          await this.docLines.setActualQty(line.id, l.qty);
        } else {
          throw badRequest(
            'NO_QTY_OR_ROLL',
            'لازم توب أو كمية',
            undefined,
            'Pick a roll or give a quantity',
          );
        }
      }
      await this.audit.record({
        action: 'fabric.return_from_cutting',
        entityType: 'Document',
        entityId: doc.id,
        factoryId: dto.factoryId,
        before: null,
        after: { docNo: `${year}/${number}`, seriesId: dto.seriesId },
      });
      const full = await this.cuttingReturns.getDetail(doc.id);
      return { ...full, docNo: docNoOf(full) };
    });
  }

  /**
   * Leftovers belong to whoever owned the fabric that was cut. When both the company's and the
   * customer's rolls of one item were cut, the store they come back to says whose these are.
   */
  private async ownersOnFloor(seriesId: string, warehouseId: string, customerId: string | null) {
    const [issued, warehouse] = await Promise.all([
      this.seriesRows.findFabricIssueLines(seriesId),
      this.warehouses.findById(warehouseId),
    ]);
    const forCustomers = warehouse?.kind === 'CUSTOMER_MATERIAL';
    return (itemId: string): string | null => {
      const owners = issued
        .filter((l) => l.itemId === itemId)
        .flatMap((l) => l.rolls.map((r) => r.roll?.ownerCustomerId ?? null));
      const customer = owners.find((o) => o !== null) ?? null;
      // Quantities carry no owner of their own: a customer store holds the series customer's.
      if (owners.length === 0) return forCustomers ? customerId : null;
      return forCustomers || !owners.includes(null) ? customer : null;
    };
  }

  /**
   * Leftovers come back at what they cost when they left. Cut from one roll, they follow that roll, also when its
   * receipt is priced later. From several, they take the average, unknown while one of them has no cost yet.
   */
  private async costOnFloor(seriesId: string) {
    const cut = await this.cuttingReturns.findCutCosts(seriesId);
    return (itemId: string): { unitCostEgp: Decimal | null; originRollId?: string } | null => {
      const parts = cut.filter((m) => m.itemId === itemId);
      if (parts.length === 0) return null;
      const [first] = parts;
      if (first.rollId && parts.every((m) => m.rollId === first.rollId))
        return {
          unitCostEgp: first.unitCostEgp && new Decimal(first.unitCostEgp),
          originRollId: first.rollId,
        };
      if (parts.some((m) => !m.unitCostEgp)) return { unitCostEgp: null };
      const qty = parts.reduce((s, m) => s.plus(m.qty), new Decimal(0));
      const value = parts.reduce((s, m) => s.plus(m.qty.mul(m.unitCostEgp!)), new Decimal(0));
      return { unitCostEgp: value.div(qty) };
    };
  }

  async reverse(id: string, reason: string) {
    const userId = this.ctx.requireUserId();
    const doc = await this.load(id);
    await this.access.require('fabric.return_from_cutting', {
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
      const after = await this.documents.setStatus(id, 'REVERSED');
      await this.audit.record({
        action: 'fabric.return_from_cutting',
        entityType: 'Document',
        entityId: id,
        factoryId: doc.factoryId,
        before: { status: doc.status },
        after: { status: after.status, reversalDocumentId: rev.id, reason },
      });
      return after;
    });
  }
}
