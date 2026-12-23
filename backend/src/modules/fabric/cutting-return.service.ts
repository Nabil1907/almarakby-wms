import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { badRequest, notFound } from '../../common/errors';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { NumberingService } from '../documents/numbering/numbering.service';
import { AccessService } from '../rbac/access.service';
import { StockEngine } from '../stock/stock.engine';
import { docNoOf } from '../stock/stock-view';
import type { CreateCuttingReturnDto } from './cutting-return.dto';
import { CuttingReturnRepository } from './cutting-return.repository';
import { DocumentRepository } from '../documents/document.repository';
import { DocumentLineRepository } from '../documents/document-line.repository';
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
    private readonly ctx: RequestContext,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly stock: StockEngine,
  ) {}

  async get(id: string) {
    const doc = await this.load(id);
    await this.access.require('fabric.return_from_cutting', {
      factoryId: doc.factoryId,
      warehouseId: doc.warehouseId ?? undefined,
    });
    return { ...doc, docNo: docNoOf(doc) };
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

    return this.tx.run(async () => {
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
        if (l.rolls?.length) {
          const rolls = await this.stock.receiveRolls({
            documentId: doc.id,
            lineId: line.id,
            warehouseId: dto.warehouseId,
            itemId: l.itemId,
            rolls: l.rolls.map((r) => ({ lot: r.lot, actualLength: new Decimal(r.actualLength) })),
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
            qty: new Decimal(l.qty),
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
