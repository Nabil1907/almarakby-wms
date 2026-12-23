import type { PermissionKey } from '../../../common/permissions';
import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { cairoDate } from '../../../common/cairo-time';
import { badRequest, notFound } from '../../../common/errors';
import { unitFactor } from '../../../common/units';
import { RequestContext } from '../../../common/request-context';
import { TransactionManager } from '../../../prisma/transaction-manager';
import { ApprovalService } from '../../approvals/approval.service';
import { AuditService } from '../../audit/audit.service';
import { NumberingService } from '../../documents/numbering/numbering.service';
import { AccessService } from '../../rbac/access.service';
import { StockEngine } from '../stock.engine';
import { docNoOf } from '../stock-view';
import type {
  CreateReclassificationDto,
  DecideReclassificationDto,
  ReclassificationListQuery,
} from './reclassification.dto';
import { ReclassificationRepository } from './reclassification.repository';
import { DocumentRepository } from '../../documents/document.repository';
import {
  itemCell,
  movedQty,
  qtyCell,
  rollsCell,
  SimplePaperService,
} from '../../documents/simple-paper.service';
import { DocumentLineRepository } from '../../documents/document-line.repository';
import { ItemRepository } from '../../catalog/item.repository';
import { WarehouseRepository } from '../../structure/warehouse.repository';
import { RollRepository } from '../roll.repository';

const STATUS_AR: Partial<Record<string, string>> = {
  PENDING_APPROVAL: 'في انتظار الاعتماد',
  POSTED: 'مرحّل',
  REJECTED: 'مرفوض',
};

const READ_KEYS: PermissionKey[] = ['stock.reclassify', 'stock.opening_balance.post'];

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
    private readonly tx: TransactionManager,
    private readonly reclassifications: ReclassificationRepository,
    private readonly documents: DocumentRepository,
    private readonly lines: DocumentLineRepository,
    private readonly rolls: RollRepository,
    private readonly items: ItemRepository,
    private readonly warehouses: WarehouseRepository,
    private readonly ctx: RequestContext,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly stock: StockEngine,
    private readonly approvals: ApprovalService,
    private readonly papers: SimplePaperService,
  ) {}

  async list(q: ReclassificationListQuery) {
    const seen = await this.access.visible(READ_KEYS, q.factoryId);
    const page = Number(q.page ?? 1);
    const { items, total } = await this.reclassifications.findPage(q, seen, page);
    return { items: items.map((d) => ({ ...d, docNo: docNoOf(d) })), total, page, pageSize: 50 };
  }

  async get(id: string) {
    const doc = await this.load(id);
    await this.access.requireAny(READ_KEYS, {
      factoryId: doc.factoryId,
      warehouseId: doc.warehouseId ?? undefined,
    });
    return { ...doc, docNo: docNoOf(doc) };
  }

  async pdf(id: string) {
    const doc = await this.get(id);
    return this.papers.print({
      audit: { action: 'reclassifications.print', entityType: 'Document', entityId: id },
      factory: doc.factory,
      copies: 'print.copies.FABRIC_ISSUE',
      doc: {
        titleAr: 'إذن إعادة تصنيف',
        titleEn: 'Reclassification Note',
        number: doc.docNo ?? '—',
        facts: [
          { label: 'التاريخ', value: cairoDate(doc.createdAt) },
          { label: 'المخزن', value: doc.warehouse!.nameAr },
          { label: 'الحالة', value: STATUS_AR[doc.status] ?? doc.status },
        ],
        signs: [
          { who: 'مقدّم الطلب', name: doc.createdBy.fullNameAr },
          { who: 'مدير المخازن' },
          { who: 'اعتماد' },
        ],
        notes: doc.notes,
      },
      columns: [
        { ar: 'من', en: 'From' },
        { ar: 'إلى', en: 'To' },
        { ar: 'الأتواب', en: 'Rolls' },
        { ar: 'الكمية', en: 'Quantity' },
        { ar: 'السبب', en: 'Reason' },
      ],
      rows: doc.lines.map((l) => [
        itemCell(l.item),
        l.toItem ? itemCell(l.toItem) : { text: '—' },
        rollsCell(l),
        qtyCell(movedQty(l), l.item.base.stockUnit.nameAr),
        { text: l.reason ?? '' },
      ]),
    });
  }

  private async load(id: string) {
    const doc = await this.reclassifications.findDetail(id);
    if (!doc) throw notFound('المستند غير موجود', 'Document not found');
    return doc;
  }

  async create(dto: CreateReclassificationDto) {
    const userId = this.ctx.requireUserId();
    await this.access.require('stock.reclassify', {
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
    for (const l of dto.lines) {
      if (!l.rollId && !l.qty)
        throw badRequest(
          'NO_QTY_OR_ROLL',
          'لازم توب أو كمية',
          undefined,
          'Pick a roll or give a quantity',
        );
      // The code of a roll may be right and only its owner unknown: the same item then says it is ours.
      if (l.fromItemId === l.toItemId && !(await this.isOwnerUnknown(l.rollId)))
        throw badRequest(
          'SAME_ITEM',
          'لا يمكن إعادة التصنيف لنفس الصنف',
          undefined,
          'Cannot reclassify to the same item',
        );
      await this.factorBetween(l.fromItemId, l.toItemId);
    }

    return this.tx.run(async () => {
      const { number, year } = await this.numbering.next(dto.factoryId, 'RECLASSIFICATION');
      const doc = await this.documents.create({
        type: 'RECLASSIFICATION',
        factoryId: dto.factoryId,
        warehouseId: dto.warehouseId,
        notes: dto.notes ?? null,
        status: 'DRAFT',
        year,
        number,
        createdById: userId,
      });
      for (let i = 0; i < dto.lines.length; i++) {
        const l = dto.lines[i];
        const line = await this.lines.create({
          documentId: doc.id,
          lineNo: i + 1,
          itemId: l.fromItemId,
          toItemId: l.toItemId,
          reason: l.reason ?? null,
          qtyActual: l.qty ?? null,
        });
        if (l.rollId) await this.lines.addRoll({ lineId: line.id, rollId: l.rollId });
      }

      const approval = await this.approvals.request({
        documentId: doc.id,
        docType: 'RECLASSIFICATION',
        factoryId: dto.factoryId,
      });
      if (approval) {
        const after = await this.documents.setStatus(doc.id, 'PENDING_APPROVAL');
        await this.audit.record({
          action: 'stock.reclassify',
          entityType: 'Document',
          entityId: doc.id,
          factoryId: dto.factoryId,
          before: null,
          after: { docNo: `${year}/${number}`, status: after.status },
        });
        return this.full(doc.id);
      }
      await this.postLines(doc.id, dto.warehouseId, userId);
      const posted = await this.documents.markPosted(doc.id, userId, new Date());
      await this.audit.record({
        action: 'stock.reclassify',
        entityType: 'Document',
        entityId: doc.id,
        factoryId: dto.factoryId,
        before: null,
        after: { docNo: `${year}/${number}`, status: posted.status },
      });
      return this.full(doc.id);
    });
  }

  private async isOwnerUnknown(rollId?: string) {
    const [roll] = await this.rolls.findByIds(rollId ? [rollId] : []);
    return !!roll?.ownerUnknown;
  }

  async decide(id: string, dto: DecideReclassificationDto) {
    const userId = this.ctx.requireUserId();
    const doc = await this.load(id);
    await this.access.require('stock.opening_balance.post', {
      factoryId: doc.factoryId,
      warehouseId: doc.warehouseId ?? undefined,
    });
    if (doc.status !== 'PENDING_APPROVAL')
      throw badRequest(
        'NOT_PENDING',
        'المستند ليس في انتظار الاعتماد',
        { status: doc.status },
        'The document is not awaiting approval',
      );
    const approval = doc.approvals[0];
    if (!approval || approval.decision !== 'PENDING')
      throw notFound('لا يوجد طلب اعتماد مفتوح لهذا المستند', 'No open approval for this document');

    return this.tx.run(async () => {
      await this.approvals.decide({
        approvalId: approval.id,
        decision: dto.decision,
        reason: dto.reason ?? null,
      });
      if (dto.decision === 'REJECTED') {
        const after = await this.documents.setStatus(id, 'REJECTED');
        await this.audit.record({
          action: 'stock.opening_balance.post',
          entityType: 'Document',
          entityId: id,
          factoryId: doc.factoryId,
          before: { status: doc.status },
          after: { status: after.status },
        });
        return this.full(id);
      }
      await this.postLines(id, doc.warehouseId!, userId);
      const after = await this.documents.markPosted(id, userId, new Date());
      await this.audit.record({
        action: 'stock.opening_balance.post',
        entityType: 'Document',
        entityId: id,
        factoryId: doc.factoryId,
        before: { status: doc.status },
        after: { status: after.status },
      });
      return this.full(id);
    });
  }

  /** Correcting a code never changes how much cloth there is: metres become yards, not the same number. */
  private async factorBetween(fromItemId: string, toItemId: string) {
    const found = await this.items.findByIdsWithCategory([fromItemId, toItemId]);
    const unitOf = (id: string) => found.find((i) => i.id === id)?.base.stockUnit;
    const from = unitOf(fromItemId);
    const to = unitOf(toItemId);
    if (!from || !to) throw notFound('الصنف غير موجود', 'Item not found');
    const factor = unitFactor(from.code, to.code);
    if (!factor)
      throw badRequest(
        'DIFFERENT_UNIT',
        `الصنفين وحدتهم مختلفة: ${from.nameAr} و${to.nameAr}`,
        { from: from.code, to: to.code },
        `The two items are counted in different units: ${from.nameEn} and ${to.nameEn}`,
      );
    return factor;
  }

  /** In a customer-material store the stock belongs to the customer whose fabric the new code is. */
  private async ownerAfter(toItemId: string, warehouseId: string) {
    const [warehouse, [item]] = await Promise.all([
      this.warehouses.findById(warehouseId),
      this.items.findByIdsWithCategory([toItemId]),
    ]);
    return warehouse?.kind === 'CUSTOMER_MATERIAL' ? (item?.customerId ?? null) : null;
  }

  private async postLines(documentId: string, warehouseId: string, userId: string) {
    const lines = await this.lines.findWithRolls(documentId);
    for (const line of lines) {
      const factor = await this.factorBetween(line.itemId, line.toItemId!);
      if (line.rolls.length > 0) {
        for (const r of line.rolls) {
          const peek = await this.rolls.getById(r.rollId!);
          const movedLength = peek.remainingLength.toString();
          await this.stock.consumeRoll({
            documentId,
            lineId: line.id,
            rollId: r.rollId!,
            type: 'RECLASSIFY_OUT',
            userId,
          });
          const [created] = await this.stock.receiveRolls({
            documentId,
            lineId: line.id,
            warehouseId,
            itemId: line.toItemId!,
            ownerCustomerId: await this.ownerAfter(line.toItemId!, warehouseId),
            rolls: [
              {
                lot: peek.lot,
                actualLength: factor.mul(movedLength).toFixed(3),
                locationId: peek.locationId,
                unitCostEgp: peek.unitCostEgp
                  ? new Decimal(peek.unitCostEgp).div(factor).toFixed(2)
                  : null,
              },
            ],
          });
          await this.lines.linkRoll(r.id, created.id);
          // The paper keeps what moved, in the old code's unit, whatever is cut from the roll later.
          await this.lines.setRollLength(r.id, movedLength);
        }
      } else {
        await this.stock.consumeQty({
          documentId,
          lineId: line.id,
          warehouseId,
          itemId: line.itemId,
          qty: new Decimal(line.qtyActual!),
          type: 'RECLASSIFY_OUT',
          userId,
        });
        await this.stock.receiveQty({
          documentId,
          lineId: line.id,
          warehouseId,
          itemId: line.toItemId!,
          ownerCustomerId: await this.ownerAfter(line.toItemId!, warehouseId),
          qty: factor.mul(line.qtyActual!).toDecimalPlaces(3),
          userId,
        });
      }
    }
  }

  private async full(id: string) {
    const doc = await this.reclassifications.getDetail(id);
    return { ...doc, docNo: docNoOf(doc) };
  }
}
