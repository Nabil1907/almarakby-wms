import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { badRequest, notFound } from '../../common/errors';
import { formatSeriesNo } from '../../common/document-number';
import { fabricOwnerLabel } from '../../common/fabric-code';
import { sizeGridFor } from '../../common/size-grid';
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
  CreateTransferDto,
  DecideTransferDto,
  ReceiveTransferDto,
  ResolveTransferDiffDto,
} from './transfers.dto';

const INCLUDE = {
  factory: true,
  warehouse: true,
  toWarehouse: true,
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
          parentItem: { include: { base: true } },
        },
      },
      rolls: { include: { roll: true } },
    },
  },
  approvals: { orderBy: { createdAt: 'desc' as const }, take: 1 },
} as const;

/** `create()` folds driver/vehicle into `notes` as "السائق: X — السيارة: Y — free text" (no
 *  dedicated columns this sprint) — parsed back out for printing, same format, nowhere else writes it. */
function parseDriverVehicle(notes: string | null): { driver?: string; vehicle?: string } {
  if (!notes) return {};
  const driver = /السائق:\s*([^—]+)/.exec(notes)?.[1]?.trim();
  const vehicle = /السيارة:\s*([^—]+)/.exec(notes)?.[1]?.trim();
  return { driver, vehicle };
}

/** إذن تحويل: fabric and finished goods between Warraq and Shubra, through transit
 *  (Sprint 6, section 7). Uses StockEngine.startTransit/endTransit, built in an earlier sprint. */
@Injectable()
export class TransfersService {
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

  async list(q: { factoryId?: string; status?: string }) {
    await this.access.require(
      'transfers.create',
      q.factoryId ? { factoryId: q.factoryId } : undefined,
    );
    const where = {
      type: 'TRANSFER' as const,
      ...(q.factoryId ? { factoryId: q.factoryId } : {}),
      ...(q.status ? { status: q.status } : {}),
    };
    const items = await this.tx.client.document.findMany({
      where,
      include: INCLUDE,
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return items.map((d) => ({ ...d, docNo: docNoOf(d) }));
  }

  async get(id: string) {
    const doc = await this.load(id);
    await this.access.require('transfers.create', {
      factoryId: doc.factoryId,
      warehouseId: doc.warehouseId ?? undefined,
    });
    return { ...doc, docNo: docNoOf(doc) };
  }

  private async load(id: string) {
    const doc = await this.tx.client.document.findUnique({ where: { id }, include: INCLUDE });
    if (!doc || doc.type !== 'TRANSFER') throw notFound('المستند غير موجود', 'Document not found');
    return doc;
  }

  async create(dto: CreateTransferDto) {
    const userId = this.ctx.requireUserId();
    await this.access.require('transfers.create', {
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
    if (dto.warehouseId === dto.toWarehouseId)
      throw badRequest(
        'SAME_WAREHOUSE',
        'لازم المخزن المرسل والمستقبِل يكونوا مختلفين',
        undefined,
        'The source and destination warehouses must differ',
      );

    const extra = [
      dto.driver ? `السائق: ${dto.driver}` : null,
      dto.vehicle ? `السيارة: ${dto.vehicle}` : null,
      dto.notes,
    ]
      .filter(Boolean)
      .join(' — ');

    return this.tx.run(async () => {
      const { number, year } = await this.numbering.next(dto.factoryId, 'TRANSFER');
      const doc = await this.tx.client.document.create({
        data: {
          type: 'TRANSFER',
          factoryId: dto.factoryId,
          warehouseId: dto.warehouseId,
          toWarehouseId: dto.toWarehouseId,
          seriesId: dto.seriesId ?? null,
          reason: dto.reason ?? null,
          notes: extra || null,
          status: 'DRAFT',
          year,
          number,
          createdById: userId,
        },
      });
      for (let i = 0; i < dto.lines.length; i++) {
        const l = dto.lines[i];
        const line = await this.tx.client.documentLine.create({
          data: { documentId: doc.id, lineNo: i + 1, itemId: l.itemId, qtySent: l.qty ?? null },
        });
        if (l.rollId)
          await this.tx.client.documentLineRoll.create({
            data: { lineId: line.id, rollId: l.rollId },
          });
      }
      const approval = await this.approvals.request({
        documentId: doc.id,
        docType: 'TRANSFER',
        factoryId: dto.factoryId,
      });
      const status = approval ? 'PENDING_APPROVAL' : 'DRAFT';
      if (approval)
        await this.tx.client.document.update({ where: { id: doc.id }, data: { status } });
      await this.audit.record({
        action: 'transfers.create',
        entityType: 'Document',
        entityId: doc.id,
        factoryId: dto.factoryId,
        before: null,
        after: { docNo: `${year}/${number}`, status },
      });
      return this.full(doc.id);
    });
  }

  async decide(id: string, dto: DecideTransferDto) {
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
      const status = dto.decision === 'APPROVED' ? 'APPROVED' : 'REJECTED';
      const after = await this.tx.client.document.update({ where: { id }, data: { status } });
      await this.audit.record({
        action: 'transfers.approve',
        entityType: 'Document',
        entityId: id,
        factoryId: doc.factoryId,
        before: { status: doc.status },
        after: { status: after.status },
      });
      return this.full(id);
    });
  }

  /** Moves the stock to transit — only once the transfer is DRAFT (no rule applied) or APPROVED. */
  async send(id: string) {
    const userId = this.ctx.requireUserId();
    const doc = await this.load(id);
    await this.access.require('transfers.send', {
      factoryId: doc.factoryId,
      warehouseId: doc.warehouseId ?? undefined,
    });
    if (doc.status !== 'DRAFT' && doc.status !== 'APPROVED')
      throw badRequest(
        'NOT_READY_TO_SEND',
        'المستند مش جاهز للإرسال',
        { status: doc.status },
        'The document is not ready to send',
      );
    return this.tx.run(async () => {
      const rollIds = doc.lines.flatMap((l) =>
        l.rolls.map((r) => r.rollId).filter((x): x is string => !!x),
      );
      const items = doc.lines
        .filter((l) => l.qtySent != null)
        .map((l) => ({
          itemId: l.itemId,
          warehouseId: doc.warehouseId!,
          qty: new Decimal(l.qtySent!),
        }));
      await this.stock.startTransit({ documentId: id, rollIds, items, userId });
      const after = await this.tx.client.document.update({
        where: { id },
        data: { status: 'SENT' },
      });
      await this.audit.record({
        action: 'transfers.send',
        entityType: 'Document',
        entityId: id,
        factoryId: doc.factoryId,
        before: { status: doc.status },
        after: { status: after.status },
      });
      return this.full(id);
    });
  }

  /** Can be called more than once: each call confirms more of what's still in transit. */
  async receive(id: string, dto: ReceiveTransferDto) {
    const userId = this.ctx.requireUserId();
    const doc = await this.load(id);
    // Scoped to the destination warehouse's own factory, not the transfer's source factory — the
    // receiving manager at the other factory is the one confirming arrival, not the sender.
    await this.access.require('transfers.receive', {
      factoryId: doc.toWarehouse?.factoryId ?? doc.factoryId,
      warehouseId: doc.toWarehouseId ?? undefined,
    });
    if (doc.status !== 'SENT' && doc.status !== 'RECEIVED_WITH_DIFF')
      throw badRequest(
        'NOT_READY_TO_RECEIVE',
        'المستند مش في الطريق',
        { status: doc.status },
        'The document is not in transit',
      );

    return this.tx.run(async () => {
      const result = await this.stock.endTransit({
        documentId: id,
        toWarehouseId: doc.toWarehouseId!,
        received: {
          rolls: dto.rolls?.map((r) => ({
            rollId: r.rollId,
            receivedLength: r.receivedLength ? new Decimal(r.receivedLength) : undefined,
            locationId: r.locationId,
          })),
          items: dto.items?.map((i) => ({ itemId: i.itemId, qty: new Decimal(i.qty) })),
        },
        userId,
      });
      for (const r of dto.rolls ?? []) {
        await this.tx.client.documentLineRoll.updateMany({
          where: { lineId: { in: doc.lines.map((l) => l.id) }, rollId: r.rollId },
          data: {
            receivedLength: r.receivedLength ?? null,
            sentLength: result.arrivedRolls.find((x) => x.id === r.rollId)?.remainingLength,
          },
        });
      }
      for (const i of dto.items ?? []) {
        const line = doc.lines.find((l) => l.itemId === i.itemId);
        if (line)
          await this.tx.client.documentLine.update({
            where: { id: line.id },
            data: { qtyReceived: i.qty },
          });
      }
      const hasDiff = result.differences.length > 0 || result.missingRolls.length > 0;
      const status = hasDiff ? 'RECEIVED_WITH_DIFF' : 'RECEIVED';
      const after = await this.tx.client.document.update({ where: { id }, data: { status } });
      await this.audit.record({
        action: 'transfers.receive',
        entityType: 'Document',
        entityId: id,
        factoryId: doc.factoryId,
        before: { status: doc.status },
        after: {
          status: after.status,
          differences: result.differences.length,
          missing: result.missingRolls.length,
        },
      });
      return this.full(id);
    });
  }

  /** The owner's decision on a short/extra line. FOUND_LATER: call receive() again once it turns
   *  up. LOST/SENT_BACK record the decision; writing the stock off needs a StockEngine primitive
   *  this sprint doesn't add (see README#Assumptions) — flagged, not silently done. */
  async resolve(id: string, dto: ResolveTransferDiffDto) {
    const userId = this.ctx.requireUserId();
    const doc = await this.load(id);
    await this.access.require('transfers.decide_diff', { factoryId: doc.factoryId });
    if (doc.status !== 'RECEIVED_WITH_DIFF')
      throw badRequest(
        'NO_DIFF',
        'لا يوجد فرق مفتوح على هذا المستند',
        { status: doc.status },
        'There is no open difference on this document',
      );
    return this.tx.run(async () => {
      if (dto.lineId)
        await this.tx.client.documentLine.update({
          where: { id: dto.lineId },
          data: {
            diffDecision: dto.decision,
            diffResolvedAt: new Date(),
            diffResolvedById: userId,
          },
        });
      await this.audit.record({
        action: 'transfers.decide_diff',
        entityType: 'Document',
        entityId: id,
        factoryId: doc.factoryId,
        before: null,
        after: {
          decision: dto.decision,
          lineId: dto.lineId,
          rollRowId: dto.rollRowId,
          reason: dto.reason,
        },
      });
      return this.full(id);
    });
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
    await this.access.require('transfers.create', {
      factoryId: doc.factoryId,
      warehouseId: doc.warehouseId ?? undefined,
    });
    const settings = await this.settings.getAll();
    const printer = await this.tx.client.user.findUnique({
      where: { id: this.ctx.requireUserId() },
      select: { fullNameAr: true },
    });
    const { driver, vehicle } = parseDriverVehicle(doc.notes);

    const fabricLs = doc.lines.filter((l) => l.item.base.category.code !== 'FINISHED');
    const finishedLs = doc.lines.filter((l) => l.item.base.category.code === 'FINISHED');

    const fabricLines = fabricLs.map((l) => ({
      itemName: `${l.item.base.nameAr} ${l.item.variantNameAr}`,
      owner: fabricOwnerLabel(l.item),
      design: l.item.design
        ? `${String(l.item.design.serialNo).padStart(3, '0')} · ${l.item.designNo ?? ''}`
        : (l.item.designNo ?? undefined),
      color: l.item.color?.nameAr ?? undefined,
      code: l.item.code,
      rolls: l.rolls.map((r) => Number(r.roll?.remainingLength ?? 0)),
      totalMeters:
        l.rolls.length > 0
          ? l.rolls.reduce((s, r) => s + Number(r.roll?.remainingLength ?? 0), 0)
          : Number(l.qtySent ?? 0),
    }));

    const byParent = new Map<string, typeof finishedLs>();
    for (const l of finishedLs) {
      const parentId = l.item.parentItemId ?? l.item.id;
      const arr = byParent.get(parentId) ?? [];
      arr.push(l);
      byParent.set(parentId, arr);
    }
    const finishedLines = [...byParent.values()].map((ls) => {
      const parent = ls[0].item.parentItem ?? ls[0].item;
      const bySize: Record<string, number> = {};
      for (const l of ls)
        if (l.item.size) bySize[l.item.size] = (bySize[l.item.size] ?? 0) + Number(l.qtySent ?? 0);
      return {
        itemName: parent.base.nameAr,
        colorName: ls[0].item.parentItem?.variantNameAr ?? ls[0].item.variantNameAr,
        code: parent.code,
        bySize,
      };
    });
    const sizes = [...sizeGridFor(finishedLs[0]?.item.base.category.code ?? 'FINISHED')];

    return this.documentPdf.renderTransfer({
      company: {
        legalNameAr: settings['company.legalNameAr'],
        addressAr: doc.factory.addressAr ?? doc.factory.nameAr,
      },
      printedBy: printer?.fullNameAr ?? '',
      printedAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
      copies: parseCopies(settings['print.copies.TRANSFER']),
      sizes,
      doc: {
        number: docNoOf(doc) ?? '—',
        paperSerialNo: doc.paperSerialNo,
        date: doc.createdAt.toISOString().slice(0, 10),
        from: doc.warehouse!.nameAr,
        to: doc.toWarehouse!.nameAr,
        seriesNo: doc.series
          ? formatSeriesNo(doc.series.factory.seriesPrefix, doc.series.no)
          : undefined,
        driver,
        vehicle,
        reason: doc.reason,
        sentBy: doc.createdBy.fullNameAr,
        receivedBy: undefined,
        notes: doc.notes,
      },
      fabricLines,
      finishedLines,
    });
  }
}
