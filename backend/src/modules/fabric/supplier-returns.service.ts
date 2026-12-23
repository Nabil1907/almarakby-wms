import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { badRequest, notFound } from '../../common/errors';
import { fabricOwnerLabel } from '../../common/fabric-code';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { ApprovalService } from '../approvals/approval.service';
import { AuditService } from '../audit/audit.service';
import { DocumentPdfService } from '../documents/document-pdf.service';
import { NumberingService } from '../documents/numbering/numbering.service';
import { parseCopies } from '../documents/print-copies';
import { AccessService } from '../rbac/access.service';
import { SettingsService } from '../settings/settings.service';
import { StockEngine } from '../stock/stock.engine';
import { docNoOf } from '../stock/stock-view';
import type {
  CreateSupplierReturnDto,
  DecideSupplierReturnDto,
  SupplierReturnListQuery,
} from './supplier-returns.dto';

const INCLUDE = {
  factory: true,
  warehouse: true,
  supplier: true,
  relatedDocument: true,
  createdBy: { select: { id: true, fullNameAr: true, fullNameEn: true } },
  lines: {
    include: {
      item: { include: { base: true, color: true, customer: true, design: true } },
      rolls: { include: { roll: true } },
    },
  },
  approvals: {
    orderBy: { createdAt: 'desc' as const },
    take: 1,
    include: { decidedBy: { select: { fullNameAr: true } } },
  },
} as const;

/** مرتجع مورد: defective fabric going back to the supplier (Sprint 6, section 8). Each line
 *  carries its own reason; posting takes the stock out, after owner approval if the rule is on. */
@Injectable()
export class SupplierReturnsService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly ctx: RequestContext,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly stock: StockEngine,
    private readonly approvals: ApprovalService,
    private readonly documentPdf: DocumentPdfService,
    private readonly settings: SettingsService,
  ) {}

  async list(q: SupplierReturnListQuery) {
    await this.access.require(
      'supplier_returns.create',
      q.factoryId ? { factoryId: q.factoryId } : undefined,
    );
    const where = {
      type: 'SUPPLIER_RETURN' as const,
      ...(q.factoryId ? { factoryId: q.factoryId } : {}),
      ...(q.supplierId ? { supplierId: q.supplierId } : {}),
      ...(q.status ? { status: q.status } : {}),
    };
    const page = Number(q.page ?? 1);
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
    await this.access.require('supplier_returns.create', {
      factoryId: doc.factoryId,
      warehouseId: doc.warehouseId ?? undefined,
    });
    return { ...doc, docNo: docNoOf(doc) };
  }

  private async load(id: string) {
    const doc = await this.tx.client.document.findUnique({ where: { id }, include: INCLUDE });
    if (!doc || doc.type !== 'SUPPLIER_RETURN')
      throw notFound('المستند غير موجود', 'Document not found');
    return doc;
  }

  async create(dto: CreateSupplierReturnDto) {
    const userId = this.ctx.requireUserId();
    await this.access.require('supplier_returns.create', {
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
    for (const l of dto.lines)
      if (!l.rollId && !l.qty)
        throw badRequest(
          'NO_QTY_OR_ROLL',
          'لازم توب أو كمية',
          undefined,
          'Pick a roll or give a quantity',
        );

    return this.tx.run(async () => {
      const { number, year } = await this.numbering.next(dto.factoryId, 'SUPPLIER_RETURN');
      const doc = await this.tx.client.document.create({
        data: {
          type: 'SUPPLIER_RETURN',
          factoryId: dto.factoryId,
          warehouseId: dto.warehouseId,
          supplierId: dto.supplierId,
          relatedDocumentId: dto.relatedDocumentId ?? null,
          notes: dto.notes ?? null,
          status: 'DRAFT',
          year,
          number,
          createdById: userId,
        },
      });
      for (let i = 0; i < dto.lines.length; i++) {
        const l = dto.lines[i];
        const line = await this.tx.client.documentLine.create({
          data: {
            documentId: doc.id,
            lineNo: i + 1,
            itemId: l.itemId,
            reason: l.reason,
            qtyActual: l.qty ?? l.length ?? null,
          },
        });
        if (l.rollId)
          await this.tx.client.documentLineRoll.create({
            data: { lineId: line.id, rollId: l.rollId, actualLength: l.length ?? null },
          });
      }

      const approval = await this.approvals.request({
        documentId: doc.id,
        docType: 'SUPPLIER_RETURN',
        factoryId: dto.factoryId,
      });
      if (approval) {
        const after = await this.tx.client.document.update({
          where: { id: doc.id },
          data: { status: 'PENDING_APPROVAL' },
        });
        await this.audit.record({
          action: 'supplier_returns.create',
          entityType: 'Document',
          entityId: doc.id,
          factoryId: dto.factoryId,
          before: null,
          after: { docNo: `${year}/${number}`, status: after.status },
        });
        return this.full(doc.id);
      }
      await this.postLines(doc.id, dto.warehouseId, userId);
      const posted = await this.tx.client.document.update({
        where: { id: doc.id },
        data: { status: 'POSTED', postedAt: new Date(), postedById: userId },
      });
      await this.audit.record({
        action: 'supplier_returns.create',
        entityType: 'Document',
        entityId: doc.id,
        factoryId: dto.factoryId,
        before: null,
        after: { docNo: `${year}/${number}`, status: posted.status },
      });
      return this.full(doc.id);
    });
  }

  async decide(id: string, dto: DecideSupplierReturnDto) {
    const userId = this.ctx.requireUserId();
    const doc = await this.load(id);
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
        const after = await this.tx.client.document.update({
          where: { id },
          data: { status: 'CANCELLED' },
        });
        await this.audit.record({
          action: 'supplier_returns.approve',
          entityType: 'Document',
          entityId: id,
          factoryId: doc.factoryId,
          before: { status: doc.status },
          after: { status: after.status },
        });
        return this.full(id);
      }
      await this.postLines(id, doc.warehouseId!, userId);
      const after = await this.tx.client.document.update({
        where: { id },
        data: { status: 'POSTED', postedAt: new Date(), postedById: userId },
      });
      await this.audit.record({
        action: 'supplier_returns.approve',
        entityType: 'Document',
        entityId: id,
        factoryId: doc.factoryId,
        before: { status: doc.status },
        after: { status: after.status },
      });
      return this.full(id);
    });
  }

  private async postLines(documentId: string, warehouseId: string, userId: string) {
    const lines = await this.tx.client.documentLine.findMany({
      where: { documentId },
      include: { rolls: true },
    });
    for (const line of lines) {
      if (line.rolls.length > 0) {
        for (const r of line.rolls) {
          await this.stock.consumeRoll({
            documentId,
            lineId: line.id,
            rollId: r.rollId!,
            type: 'RETURN_OUT',
            length: r.actualLength ? new Decimal(r.actualLength) : undefined,
            userId,
          });
        }
      } else {
        await this.stock.consumeQty({
          documentId,
          lineId: line.id,
          warehouseId,
          itemId: line.itemId,
          qty: new Decimal(line.qtyActual!),
          type: 'RETURN_OUT',
          userId,
        });
      }
    }
  }

  private async full(id: string) {
    const doc = await this.tx.client.document.findUniqueOrThrow({
      where: { id },
      include: INCLUDE,
    });
    return { ...doc, docNo: docNoOf(doc) };
  }

  async pdf(id: string): Promise<Buffer> {
    const doc = await this.load(id);
    await this.access.require('supplier_returns.create', {
      factoryId: doc.factoryId,
      warehouseId: doc.warehouseId ?? undefined,
    });
    const settings = await this.settings.getAll();
    const printer = await this.tx.client.user.findUnique({
      where: { id: this.ctx.requireUserId() },
      select: { fullNameAr: true },
    });
    const lines = doc.lines.map((l) => {
      const isRoll = l.rolls.length > 0;
      return {
        itemName: `${l.item.base.nameAr} ${l.item.variantNameAr}`,
        owner: fabricOwnerLabel(l.item),
        design: l.item.design
          ? `${String(l.item.design.serialNo).padStart(3, '0')} · ${l.item.designNo ?? ''}`
          : (l.item.designNo ?? undefined),
        color: l.item.color?.nameAr ?? undefined,
        code: l.item.code,
        rolls: isRoll ? l.rolls.map((r) => Number(r.actualLength ?? 0)) : [],
        totalMeters: isRoll
          ? l.rolls
              .reduce((s, r) => s.plus(new Decimal(r.actualLength ?? 0)), new Decimal(0))
              .toNumber()
          : Number(l.qtyActual ?? 0),
        reason: l.reason,
      };
    });
    await this.audit.recordStandalone({
      action: 'supplier_returns.create',
      entityType: 'Document',
      entityId: id,
      factoryId: doc.factoryId,
      before: null,
      after: { pdf: true },
    });
    return this.documentPdf.renderSupplierReturn({
      company: {
        legalNameAr: settings['company.legalNameAr'],
        addressAr: doc.factory.addressAr ?? doc.factory.nameAr,
      },
      printedBy: printer?.fullNameAr ?? '',
      printedAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
      copies: parseCopies(settings['print.copies.ISSUE']),
      doc: {
        number: docNoOf(doc) ?? '—',
        date: doc.createdAt.toISOString().slice(0, 10),
        partyName: doc.supplier?.nameAr ?? '',
        relatedDocNo: doc.relatedDocument ? docNoOf(doc.relatedDocument, doc.factory.code) : null,
        warehouse: doc.warehouse!.nameAr,
        issuedBy: doc.createdBy.fullNameAr,
        approvedBy: doc.approvals[0]?.decidedBy?.fullNameAr ?? '',
        notes: doc.notes,
      },
      lines,
    });
  }
}
