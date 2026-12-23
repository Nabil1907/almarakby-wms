import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { badRequest, notFound } from '../../../common/errors';
import { RequestContext } from '../../../common/request-context';
import { PrismaService } from '../../../prisma/prisma.service';
import { ApprovalService } from '../../approvals/approval.service';
import { AuditService } from '../../audit/audit.service';
import { NumberingService } from '../../documents/numbering/numbering.service';
import { AccessService } from '../../rbac/access.service';
import { StockEngine } from '../stock.engine';
import { docNoOf, itemInclude } from '../stock-view';
import type { CreateReclassificationDto, DecideReclassificationDto } from './reclassification.dto';

const INCLUDE = {
  factory: true,
  warehouse: true,
  createdBy: { select: { id: true, fullNameAr: true, fullNameEn: true } },
  lines: { include: { item: { include: itemInclude }, toItem: { include: itemInclude }, rolls: { include: { roll: true } } } },
  approvals: { orderBy: { createdAt: 'desc' as const }, take: 1 },
} as const;

/**
 * إعادة تصنيف: moves a roll or a quantity from an unclassified (owner/origin unknown) item code
 * to the correct one, as a paired out/in stock movement, after owner approval (Sprint 5, 0b.5).
 * Reclassifying into a customer-owned item still obeys the stock engine's placement rule (customer
 * material only fits a customer-material or WIP warehouse) — a reclassification across warehouse
 * kinds isn't supported here; that needs a transfer, same as any other cross-warehouse move.
 */
@Injectable()
export class ReclassificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: RequestContext,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly stock: StockEngine,
    private readonly approvals: ApprovalService,
  ) {}

  async get(id: string) {
    const doc = await this.load(id);
    await this.access.requireAny(['stock.reclassify', 'stock.opening_balance.post'], { factoryId: doc.factoryId, warehouseId: doc.warehouseId ?? undefined });
    return { ...doc, docNo: docNoOf(doc) };
  }

  private async load(id: string) {
    const doc = await this.prisma.document.findUnique({ where: { id }, include: INCLUDE });
    if (!doc || doc.type !== 'RECLASSIFICATION') throw notFound('المستند غير موجود', 'Document not found');
    return doc;
  }

  async create(dto: CreateReclassificationDto) {
    const userId = this.ctx.requireUserId();
    await this.access.require('stock.reclassify', { factoryId: dto.factoryId, warehouseId: dto.warehouseId });
    if (dto.lines.length === 0) throw badRequest('NO_LINES', 'لازم سطر واحد على الأقل', undefined, 'At least one line is required');
    for (const l of dto.lines) {
      if (!l.rollId && !l.qty) throw badRequest('NO_QTY_OR_ROLL', 'لازم توب أو كمية', undefined, 'Pick a roll or give a quantity');
      if (l.fromItemId === l.toItemId) throw badRequest('SAME_ITEM', 'لا يمكن إعادة التصنيف لنفس الصنف', undefined, 'Cannot reclassify to the same item');
    }

    return this.prisma.$transaction(async (tx) => {
      const { number, year } = await this.numbering.next(tx, dto.factoryId, 'RECLASSIFICATION');
      const doc = await tx.document.create({
        data: { type: 'RECLASSIFICATION', factoryId: dto.factoryId, warehouseId: dto.warehouseId, notes: dto.notes ?? null, status: 'DRAFT', year, number, createdById: userId },
      });
      for (let i = 0; i < dto.lines.length; i++) {
        const l = dto.lines[i];
        const line = await tx.documentLine.create({ data: { documentId: doc.id, lineNo: i + 1, itemId: l.fromItemId, toItemId: l.toItemId, reason: l.reason ?? null, qtyActual: l.qty ?? null } });
        if (l.rollId) await tx.documentLineRoll.create({ data: { lineId: line.id, rollId: l.rollId } });
      }

      const approval = await this.approvals.request(tx, { documentId: doc.id, docType: 'RECLASSIFICATION', factoryId: dto.factoryId });
      if (approval) {
        const after = await tx.document.update({ where: { id: doc.id }, data: { status: 'PENDING_APPROVAL' } });
        await this.audit.record(tx, { action: 'stock.reclassify', entityType: 'Document', entityId: doc.id, factoryId: dto.factoryId, before: null, after: { docNo: `${year}/${number}`, status: after.status } });
        return this.full(tx, doc.id);
      }
      await this.postLines(tx, doc.id, dto.warehouseId, userId);
      const posted = await tx.document.update({ where: { id: doc.id }, data: { status: 'POSTED', postedAt: new Date(), postedById: userId } });
      await this.audit.record(tx, { action: 'stock.reclassify', entityType: 'Document', entityId: doc.id, factoryId: dto.factoryId, before: null, after: { docNo: `${year}/${number}`, status: posted.status } });
      return this.full(tx, doc.id);
    });
  }

  async decide(id: string, dto: DecideReclassificationDto) {
    const userId = this.ctx.requireUserId();
    const doc = await this.load(id);
    await this.access.require('stock.opening_balance.post', { factoryId: doc.factoryId, warehouseId: doc.warehouseId ?? undefined });
    if (doc.status !== 'PENDING_APPROVAL') throw badRequest('NOT_PENDING', 'المستند ليس في انتظار الاعتماد', { status: doc.status }, 'The document is not awaiting approval');
    const approval = doc.approvals[0];
    if (!approval || approval.decision !== 'PENDING') throw notFound('لا يوجد طلب اعتماد مفتوح لهذا المستند', 'No open approval for this document');

    return this.prisma.$transaction(async (tx) => {
      await this.approvals.decide(tx, { approvalId: approval.id, decision: dto.decision, reason: dto.reason ?? null });
      if (dto.decision === 'REJECTED') {
        const after = await tx.document.update({ where: { id }, data: { status: 'CANCELLED' } });
        await this.audit.record(tx, { action: 'stock.opening_balance.post', entityType: 'Document', entityId: id, factoryId: doc.factoryId, before: { status: doc.status }, after: { status: after.status } });
        return this.full(tx, id);
      }
      await this.postLines(tx, id, doc.warehouseId!, userId);
      const after = await tx.document.update({ where: { id }, data: { status: 'POSTED', postedAt: new Date(), postedById: userId } });
      await this.audit.record(tx, { action: 'stock.opening_balance.post', entityType: 'Document', entityId: id, factoryId: doc.factoryId, before: { status: doc.status }, after: { status: after.status } });
      return this.full(tx, id);
    });
  }

  private async postLines(tx: Parameters<StockEngine['consumeQty']>[0], documentId: string, warehouseId: string, userId: string) {
    const lines = await tx.documentLine.findMany({ where: { documentId }, include: { rolls: true } });
    for (const line of lines) {
      if (line.rolls.length > 0) {
        for (const r of line.rolls) {
          const peek = await tx.roll.findUniqueOrThrow({ where: { id: r.rollId! } });
          const movedLength = peek.remainingLength.toString();
          await this.stock.consumeRoll(tx, { documentId, lineId: line.id, rollId: r.rollId!, type: 'RECLASSIFY_OUT', userId });
          const [created] = await this.stock.receiveRolls(tx, {
            documentId,
            lineId: line.id,
            warehouseId,
            itemId: line.toItemId!,
            rolls: [{ lot: peek.lot, actualLength: movedLength, locationId: peek.locationId, unitCostEgp: peek.unitCostEgp?.toString() ?? null }],
          });
          await tx.documentLineRoll.update({ where: { id: r.id }, data: { rollId: created.id } });
        }
      } else {
        await this.stock.consumeQty(tx, { documentId, lineId: line.id, warehouseId, itemId: line.itemId, qty: new Decimal(line.qtyActual!), type: 'RECLASSIFY_OUT', userId });
        await this.stock.receiveQty(tx, { documentId, lineId: line.id, warehouseId, itemId: line.toItemId!, qty: new Decimal(line.qtyActual!), userId });
      }
    }
  }

  private async full(tx: { document: PrismaService['document'] }, id: string) {
    const doc = await tx.document.findUniqueOrThrow({ where: { id }, include: INCLUDE });
    return { ...doc, docNo: docNoOf(doc) };
  }
}
