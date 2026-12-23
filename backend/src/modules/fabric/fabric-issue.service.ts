import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { badRequest, notFound } from '../../common/errors';
import { fabricOwnerLabel } from '../../common/fabric-code';
import { formatSeriesNo } from '../../common/document-number';
import type { ConsumeType } from '../stock/stock.types';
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
  CreateFabricIssueDto,
  DecideFabricIssueDto,
  FabricIssueListQuery,
} from './fabric-issue.dto';

const INCLUDE = {
  factory: true,
  warehouse: true,
  customer: true,
  workshop: true,
  series: { include: { factory: true } },
  createdBy: { select: { id: true, fullNameAr: true, fullNameEn: true } },
  lines: {
    include: {
      item: {
        include: {
          base: { include: { category: true } },
          color: true,
          customer: true,
          design: true,
        },
      },
      rolls: { include: { roll: true } },
    },
  },
  approvals: {
    orderBy: { createdAt: 'desc' as const },
    take: 1,
    include: { decidedBy: { select: { fullNameAr: true } } },
  },
} as const;

const MOVEMENT_TYPE: Record<string, ConsumeType> = {
  TO_CUTTING: 'ISSUE_TO_WIP',
  SOLD: 'SALE',
  // No better fit in the closed MovementType enum (see README#Assumptions); fabricIssueKind
  // on the document is what tells the two apart for reporting.
  OUTSIDE_MAKER: 'RETURN_OUT',
  BACK_TO_CUSTOMER: 'RETURN_OUT',
};

/** إذن صرف قماش: fabric leaving the fabric store, one of four kinds (Sprint 6, section 3).
 *  draft → (pending approval, if the rule is on) → posted; reversed through the stock engine. */
@Injectable()
export class FabricIssueService {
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

  async list(q: FabricIssueListQuery) {
    await this.access.require('fabric.issue', q.factoryId ? { factoryId: q.factoryId } : undefined);
    const where = {
      type: 'FABRIC_ISSUE' as const,
      ...(q.factoryId ? { factoryId: q.factoryId } : {}),
      ...(q.kind ? { fabricIssueKind: q.kind } : {}),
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
    await this.access.require('fabric.issue', {
      factoryId: doc.factoryId,
      warehouseId: doc.warehouseId ?? undefined,
    });
    return { ...doc, docNo: docNoOf(doc) };
  }

  private async load(id: string) {
    const doc = await this.tx.client.document.findUnique({ where: { id }, include: INCLUDE });
    if (!doc || doc.type !== 'FABRIC_ISSUE')
      throw notFound('المستند غير موجود', 'Document not found');
    return doc;
  }

  async create(dto: CreateFabricIssueDto) {
    const userId = this.ctx.requireUserId();
    await this.access.require('fabric.issue', {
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

    let series: {
      id: string;
      factoryId: string;
      isClosed: boolean;
      customerId: string | null;
      no: number;
      factory: { seriesPrefix: string };
    } | null = null;
    if (dto.kind === 'TO_CUTTING') {
      series = await this.tx.client.series.findUnique({
        where: { id: dto.seriesId },
        include: { factory: true },
      });
      if (!series || series.factoryId !== dto.factoryId)
        throw badRequest(
          'SERIES_NOT_FOUND',
          'السري غير موجود في هذا المصنع',
          undefined,
          'Series not found in this factory',
        );
      if (series.isClosed)
        throw badRequest('SERIES_CLOSED', 'السري مقفول', undefined, 'This series is closed');
    }
    if (dto.kind === 'OUTSIDE_MAKER') {
      const workshop = await this.tx.client.workshop.findUnique({ where: { id: dto.workshopId } });
      if (!workshop || workshop.kind !== 'OUTSIDE_MAKER')
        throw badRequest(
          'NOT_AN_OUTSIDE_MAKER',
          'لازم تختار مصنّع خارجي',
          undefined,
          'Pick an outside maker',
        );
    }

    // Pre-validate ownership rules against the fabric store before touching stock.
    const rollIds = dto.lines.map((l) => l.rollId).filter((x): x is string => !!x);
    const rolls = rollIds.length
      ? await this.tx.client.roll.findMany({
          where: { id: { in: rollIds } },
          include: { ownerCustomer: true },
        })
      : [];
    const rollById = new Map(rolls.map((r) => [r.id, r]));
    for (const line of dto.lines) {
      if (!line.rollId && !line.qty)
        throw badRequest(
          'NO_QTY_OR_ROLL',
          'لازم توب أو كمية',
          undefined,
          'Pick a roll or give a quantity',
        );
      const roll = line.rollId ? rollById.get(line.rollId) : null;
      if (line.rollId && !roll) throw notFound('التوب غير موجود', 'Roll not found');
      const owner = roll?.ownerCustomerId ?? null;
      if (roll?.ownerCustomer?.isSystemUnknownOwner)
        throw badRequest(
          'UNKNOWN_OWNER',
          'القماش ده لسه مش متصنّف، لازم تُعاد تصنيفه الأول',
          undefined,
          'This fabric is not yet classified; it must be reclassified first',
        );
      if (dto.kind === 'TO_CUTTING' && series?.customerId && owner && owner !== series.customerId)
        throw badRequest(
          'OWNER_MISMATCH',
          'قماش العميل ده مش نفس عميل السري',
          undefined,
          'This customer fabric does not match the series customer',
        );
      if (dto.kind === 'SOLD' && owner && owner !== dto.customerId)
        throw badRequest(
          'OWNER_MISMATCH',
          'قماش العميل ده مينفعش يتباع لعميل تاني',
          undefined,
          'Customer fabric can only be sold to its own customer',
        );
      if (dto.kind === 'BACK_TO_CUSTOMER') {
        if (!owner)
          throw badRequest(
            'COMPANY_FABRIC',
            'قماش الشركة مينفعش يرجع لعميل',
            undefined,
            "Company fabric can't go back to a customer",
          );
        if (owner !== dto.customerId)
          throw badRequest(
            'OWNER_MISMATCH',
            'التوب ده ملك عميل تاني',
            undefined,
            'This roll belongs to a different customer',
          );
      }
    }

    const movementType = MOVEMENT_TYPE[dto.kind];

    return this.tx.run(async () => {
      const { number, year } = await this.numbering.next(dto.factoryId, 'FABRIC_ISSUE');
      const workOrderNo =
        dto.kind === 'TO_CUTTING' && series
          ? formatSeriesNo(series.factory.seriesPrefix, series.no)
          : null;
      const doc = await this.tx.client.document.create({
        data: {
          type: 'FABRIC_ISSUE',
          fabricIssueKind: dto.kind,
          factoryId: dto.factoryId,
          warehouseId: dto.warehouseId,
          seriesId: series?.id ?? null,
          customerId: dto.customerId ?? null,
          workshopId: dto.workshopId ?? null,
          customerFabricOrderId: dto.customerFabricOrderId ?? null,
          workOrderNo,
          paperSerialNo: dto.paperSerialNo ?? null,
          recipientDocNo: dto.recipientDocNo ?? null,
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
        docType: 'FABRIC_ISSUE',
        factoryId: dto.factoryId,
      });
      if (approval) {
        await this.tx.client.document.update({
          where: { id: doc.id },
          data: { status: 'PENDING_APPROVAL' },
        });
        await this.audit.record({
          action: 'fabric.issue',
          entityType: 'Document',
          entityId: doc.id,
          factoryId: dto.factoryId,
          before: null,
          after: { docNo: `${year}/${number}`, status: 'PENDING_APPROVAL' },
        });
        return this.full(doc.id);
      }
      await this.postLines(doc.id, dto.warehouseId, movementType, dto.customerId ?? null, userId);
      const posted = await this.tx.client.document.update({
        where: { id: doc.id },
        data: { status: 'POSTED', postedAt: new Date(), postedById: userId },
      });
      await this.audit.record({
        action: 'fabric.issue',
        entityType: 'Document',
        entityId: doc.id,
        factoryId: dto.factoryId,
        before: null,
        after: { docNo: `${year}/${number}`, status: posted.status },
      });
      return this.full(doc.id);
    });
  }

  /** Decides a pending approval; on APPROVED, posts the actual stock movement for the first time. */
  async decide(id: string, dto: DecideFabricIssueDto) {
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
          data: { status: 'REJECTED' },
        });
        await this.audit.record({
          action: 'fabric.issue.approve',
          entityType: 'Document',
          entityId: id,
          factoryId: doc.factoryId,
          before: { status: doc.status },
          after: { status: after.status },
        });
        return this.full(id);
      }
      await this.postLines(
        id,
        doc.warehouseId!,
        MOVEMENT_TYPE[doc.fabricIssueKind!],
        doc.customerId ?? null,
        userId,
      );
      const after = await this.tx.client.document.update({
        where: { id },
        data: { status: 'POSTED', postedAt: new Date(), postedById: userId },
      });
      await this.audit.record({
        action: 'fabric.issue.approve',
        entityType: 'Document',
        entityId: id,
        factoryId: doc.factoryId,
        before: { status: doc.status },
        after: { status: after.status },
      });
      return this.full(id);
    });
  }

  private async postLines(
    documentId: string,
    warehouseId: string,
    type: ConsumeType,
    ownerCustomerId: string | null,
    userId: string,
  ) {
    const lines = await this.tx.client.documentLine.findMany({
      where: { documentId },
      include: { rolls: true },
    });
    for (const line of lines) {
      if (line.rolls.length > 0) {
        for (const r of line.rolls) {
          const { movement } = await this.stock.consumeRoll({
            documentId,
            lineId: line.id,
            rollId: r.rollId!,
            type,
            length: r.actualLength ? new Decimal(r.actualLength) : undefined,
            userId,
          });
          // Whole-roll consumption leaves `length` undefined, so the consumed length is only known
          // from the movement's result — persist it so downstream reconciliation (e.g. series
          // fabricOutstanding) sees the true amount instead of a null actualLength.
          if (!r.actualLength)
            await this.tx.client.documentLineRoll.update({
              where: { id: r.id },
              data: { actualLength: new Decimal(movement.qty).abs().toFixed(3) },
            });
        }
      } else {
        await this.stock.consumeQty({
          documentId,
          lineId: line.id,
          warehouseId,
          itemId: line.itemId,
          ownerCustomerId,
          qty: new Decimal(line.qtyActual!),
          type,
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
    await this.access.require('fabric.issue', {
      factoryId: doc.factoryId,
      warehouseId: doc.warehouseId ?? undefined,
    });
    const settings = await this.settings.getAll();
    const destination =
      doc.fabricIssueKind === 'TO_CUTTING'
        ? (
            await this.tx.client.warehouse.findFirst({
              where: { factoryId: doc.factoryId, kind: 'WIP' },
            })
          )?.nameAr
        : doc.fabricIssueKind === 'OUTSIDE_MAKER'
          ? doc.workshop?.nameAr
          : doc.customer?.nameAr;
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
      };
    });
    await this.audit.recordStandalone({
      action: 'fabric.issue',
      entityType: 'Document',
      entityId: id,
      factoryId: doc.factoryId,
      before: null,
      after: { pdf: true },
    });
    const printer = await this.tx.client.user.findUnique({
      where: { id: this.ctx.requireUserId() },
      select: { fullNameAr: true },
    });
    return this.documentPdf.renderFabricIssue({
      company: {
        legalNameAr: settings['company.legalNameAr'],
        addressAr: doc.factory.addressAr ?? doc.factory.nameAr,
      },
      printedBy: printer?.fullNameAr ?? '',
      printedAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
      copies: parseCopies(settings['print.copies.ISSUE']),
      doc: {
        number: docNoOf(doc) ?? '—',
        paperSerialNo: doc.paperSerialNo,
        date: doc.createdAt.toISOString().slice(0, 10),
        isCustomer: false,
        partyName: '',
        warehouse: doc.warehouse!.nameAr,
        destination: destination ?? '',
        workOrderNo: doc.workOrderNo,
        recipientDocNo: doc.recipientDocNo,
        issuedBy: doc.createdBy.fullNameAr,
        approvedBy: doc.approvals[0]?.decidedBy?.fullNameAr ?? '',
      },
      lines,
    });
  }

  /** Reversal through the stock engine, never delete (Sprint 6, section 3). */
  async reverse(id: string, reason: string) {
    const userId = this.ctx.requireUserId();
    const doc = await this.load(id);
    await this.access.require('fabric.issue', {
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
        action: 'fabric.issue',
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
