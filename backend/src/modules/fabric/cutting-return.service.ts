import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { badRequest, notFound } from '../../common/errors';
import { RequestContext } from '../../common/request-context';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NumberingService } from '../documents/numbering/numbering.service';
import { AccessService } from '../rbac/access.service';
import { StockEngine } from '../stock/stock.engine';
import { docNoOf } from '../stock/stock-view';
import type { CreateCuttingReturnDto } from './cutting-return.dto';

const INCLUDE = {
  factory: true,
  warehouse: true,
  series: true,
  createdBy: { select: { id: true, fullNameAr: true, fullNameEn: true } },
  lines: { include: { item: true, rolls: { include: { roll: true } } } },
} as const;

/** رجوع بواقي من القص: fabric leftovers back from the cutting floor to the fabric store, against
 *  the series they were cut for (Sprint 6, section 4). Posts directly — no approval step. */
@Injectable()
export class CuttingReturnService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: RequestContext,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly stock: StockEngine,
  ) {}

  async get(id: string) {
    const doc = await this.load(id);
    await this.access.require('fabric.return_from_cutting', { factoryId: doc.factoryId, warehouseId: doc.warehouseId ?? undefined });
    return { ...doc, docNo: docNoOf(doc) };
  }

  private async load(id: string) {
    const doc = await this.prisma.document.findUnique({ where: { id }, include: INCLUDE });
    if (!doc || doc.type !== 'CUTTING_RETURN') throw notFound('المستند غير موجود', 'Document not found');
    return doc;
  }

  async create(dto: CreateCuttingReturnDto) {
    const userId = this.ctx.requireUserId();
    await this.access.require('fabric.return_from_cutting', { factoryId: dto.factoryId, warehouseId: dto.warehouseId });
    if (dto.lines.length === 0) throw badRequest('NO_LINES', 'لازم سطر واحد على الأقل', undefined, 'At least one line is required');

    const series = await this.prisma.series.findUnique({ where: { id: dto.seriesId } });
    if (!series || series.factoryId !== dto.factoryId) throw badRequest('SERIES_NOT_FOUND', 'السري غير موجود في هذا المصنع', undefined, 'Series not found in this factory');
    if (series.isClosed) throw badRequest('SERIES_CLOSED', 'السري مقفول', undefined, 'This series is closed');

    return this.prisma.$transaction(async (tx) => {
      const { number, year } = await this.numbering.next(tx, dto.factoryId, 'CUTTING_RETURN');
      const doc = await tx.document.create({
        data: {
          type: 'CUTTING_RETURN',
          factoryId: dto.factoryId,
          warehouseId: dto.warehouseId,
          seriesId: dto.seriesId,
          notes: dto.notes ?? null,
          status: 'POSTED',
          year,
          number,
          createdById: userId,
          postedAt: new Date(),
          postedById: userId,
        },
      });
      for (let i = 0; i < dto.lines.length; i++) {
        const l = dto.lines[i];
        const line = await tx.documentLine.create({ data: { documentId: doc.id, lineNo: i + 1, itemId: l.itemId } });
        if (l.rolls?.length) {
          const rolls = await this.stock.receiveRolls(tx, {
            documentId: doc.id,
            lineId: line.id,
            warehouseId: dto.warehouseId,
            itemId: l.itemId,
            rolls: l.rolls.map((r) => ({ lot: r.lot, actualLength: new Decimal(r.actualLength) })),
            userId,
          });
          await tx.documentLine.update({ where: { id: line.id }, data: { qtyActual: rolls.reduce((s, r) => s.plus(r.originalLength), new Decimal(0)).toString() } });
        } else if (l.qty) {
          await this.stock.receiveQty(tx, { documentId: doc.id, lineId: line.id, warehouseId: dto.warehouseId, itemId: l.itemId, qty: new Decimal(l.qty), userId });
          await tx.documentLine.update({ where: { id: line.id }, data: { qtyActual: l.qty } });
        } else {
          throw badRequest('NO_QTY_OR_ROLL', 'لازم توب أو كمية', undefined, 'Pick a roll or give a quantity');
        }
      }
      await this.audit.record(tx, { action: 'fabric.return_from_cutting', entityType: 'Document', entityId: doc.id, factoryId: dto.factoryId, before: null, after: { docNo: `${year}/${number}`, seriesId: dto.seriesId } });
      const full = await tx.document.findUniqueOrThrow({ where: { id: doc.id }, include: INCLUDE });
      return { ...full, docNo: docNoOf(full) };
    });
  }

  async reverse(id: string, reason: string) {
    const userId = this.ctx.requireUserId();
    const doc = await this.load(id);
    await this.access.require('fabric.return_from_cutting', { factoryId: doc.factoryId, warehouseId: doc.warehouseId ?? undefined });
    if (doc.status !== 'POSTED') throw badRequest('CANNOT_REVERSE', 'مينفعش تعكس المستند في حالته الحالية', undefined, 'Cannot reverse a document in its current state');
    return this.prisma.$transaction(async (tx) => {
      const { number, year } = await this.numbering.next(tx, doc.factoryId, 'REVERSAL');
      const rev = await tx.document.create({
        data: { type: 'REVERSAL', factoryId: doc.factoryId, warehouseId: doc.warehouseId, reversesDocumentId: doc.id, reason, status: 'POSTED', year, number, createdById: userId, postedAt: new Date(), postedById: userId },
      });
      await this.stock.reverse(tx, { originalDocumentId: doc.id, reversalDocumentId: rev.id, userId });
      const after = await tx.document.update({ where: { id }, data: { status: 'REVERSED' } });
      await this.audit.record(tx, { action: 'fabric.return_from_cutting', entityType: 'Document', entityId: id, factoryId: doc.factoryId, before: { status: doc.status }, after: { status: after.status, reversalDocumentId: rev.id, reason } });
      return after;
    });
  }
}
