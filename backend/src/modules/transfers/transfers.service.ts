import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { cairoDate, cairoDateTime } from '../../common/cairo-time';
import { badRequest, notFound } from '../../common/errors';
import type { PermissionKey } from '../../common/permissions';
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
import { NotificationService } from '../notifications/notification.service';
import { AccessService } from '../rbac/access.service';
import { PermissionService } from '../rbac/permission.service';
import { SettingsService } from '../settings/settings.service';
import { InStoreService } from '../stock/in-store.service';
import { StockEngine } from '../stock/stock.engine';
import { docNoOf } from '../stock/stock-view';
import type {
  CreateTransferDto,
  DecideTransferDto,
  ReceiveTransferDto,
  ResolveTransferDiffDto,
} from './transfers.dto';
import { openLines, outstandingOf } from './transfer-difference';
import { TransferRepository, type TransferDetail } from './transfer.repository';
import { DocumentRepository } from '../documents/document.repository';
import { lockUnchanged } from '../documents/lock-unchanged';
import { DocumentLineRepository } from '../documents/document-line.repository';
import { UserRepository } from '../users/user.repository';

/** Any of these, at either end, lets a user open a transfer. */
const TRANSFER_KEYS: PermissionKey[] = [
  'transfers.create',
  'transfers.receive',
  'transfers.send',
  'transfers.approve',
  'transfers.decide_diff',
];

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
    private readonly transfers: TransferRepository,
    private readonly documents: DocumentRepository,
    private readonly docLines: DocumentLineRepository,
    private readonly users: UserRepository,
    private readonly ctx: RequestContext,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly stock: StockEngine,
    private readonly approvals: ApprovalService,
    private readonly documentPdf: DocumentPdfService,
    private readonly settings: SettingsService,
    private readonly inStore: InStoreService,
    private readonly notifications: NotificationService,
    private readonly perms: PermissionService,
  ) {}

  /** What became of a transfer, to whoever asked for it (not when they did it themselves). */
  private async tellCreator(doc: TransferDetail, what: string, titleAr: string, titleEn: string) {
    if (doc.createdById === this.ctx.requireUserId()) return;
    const no = docNoOf(doc) ?? '';
    await this.notifications.notify([doc.createdById], {
      type: `transfer.${what}`,
      documentId: doc.id,
      titleAr: `التحويل ${no} ${titleAr}`,
      titleEn: `Transfer ${no} ${titleEn}`,
    });
  }

  async list(q: { factoryId?: string; warehouseId?: string; status?: string }) {
    const seen = await this.access.visible(TRANSFER_KEYS, q.factoryId);
    const items = await this.transfers.findRecent(seen, {
      status: q.status,
      warehouseId: q.warehouseId,
    });
    return items.map((d) => ({ ...d, docNo: docNoOf(d) }));
  }

  async get(id: string) {
    const doc = await this.load(id);
    await this.requireEitherEnd(doc);
    return { ...doc, docNo: docNoOf(doc) };
  }

  /** The receiving side opens a transfer just like the sending side. */
  private async requireEitherEnd(doc: TransferDetail): Promise<void> {
    const destination = {
      factoryId: doc.toWarehouse?.factoryId ?? doc.factoryId,
      warehouseId: doc.toWarehouseId,
    };
    for (const key of TRANSFER_KEYS) if (await this.access.has(key, destination)) return;
    await this.access.requireAny(TRANSFER_KEYS, {
      factoryId: doc.factoryId,
      warehouseId: doc.warehouseId,
    });
  }

  private async load(id: string) {
    const doc = await this.transfers.findDetail(id);
    if (!doc) throw notFound('المستند غير موجود', 'Document not found');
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
    await this.inStore.require(dto.warehouseId, dto.lines);

    const extra = [
      dto.driver ? `السائق: ${dto.driver}` : null,
      dto.vehicle ? `السيارة: ${dto.vehicle}` : null,
      dto.notes,
    ]
      .filter(Boolean)
      .join(' — ');

    return this.tx.run(async () => {
      const { number, year } = await this.numbering.next(dto.factoryId, 'TRANSFER');
      const doc = await this.documents.create({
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
      });
      for (let i = 0; i < dto.lines.length; i++) {
        const l = dto.lines[i];
        const line = await this.docLines.create({
          documentId: doc.id,
          lineNo: i + 1,
          itemId: l.itemId,
          qtySent: l.qty ?? null,
        });
        if (l.rollId) await this.docLines.addRoll({ lineId: line.id, rollId: l.rollId });
      }
      const approval = await this.approvals.request({
        documentId: doc.id,
        docType: 'TRANSFER',
        factoryId: dto.factoryId,
      });
      const status = approval ? 'PENDING_APPROVAL' : 'DRAFT';
      if (approval) await this.documents.setStatus(doc.id, status);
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

  /** An approved transfer that was not sent can still be refused: its goods may be gone by then. */
  private async withdraw(doc: TransferDetail, reason?: string) {
    await this.access.require('transfers.approve', { factoryId: doc.factoryId });
    return this.tx.run(async () => {
      await this.documents.lockById(doc.id);
      if ((await this.transfers.getDetail(doc.id)).status !== 'APPROVED')
        throw badRequest(
          'NOT_PENDING',
          'التحويل اتبعت خلاص',
          undefined,
          'The transfer was already sent',
        );
      const after = await this.documents.setStatus(doc.id, 'REJECTED');
      await this.audit.record({
        action: 'transfers.approve',
        entityType: 'Document',
        entityId: doc.id,
        factoryId: doc.factoryId,
        before: { status: doc.status },
        after: { status: after.status, reason: reason ?? null },
      });
      const why = reason ? `: ${reason}` : '';
      await this.tellCreator(
        doc,
        'refused',
        `اترفض قبل ما يتبعت${why}`,
        `was refused before it was sent${why}`,
      );
      return this.full(doc.id);
    });
  }

  private async sendsItself(doc: TransferDetail) {
    const scope = { factoryId: doc.factoryId, warehouseId: doc.warehouseId ?? undefined };
    return (
      !!(await this.perms.can(doc.createdById, 'transfers.send', scope)) &&
      !(await this.perms.can(doc.createdById, 'transfers.approve'))
    );
  }

  async decide(id: string, dto: DecideTransferDto) {
    const doc = await this.load(id);
    if (doc.status === 'APPROVED' && dto.decision === 'REJECTED')
      return this.withdraw(doc, dto.reason);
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
        // Whoever sends it themselves hears "approved, yours to send" as a task; once is enough.
        tellCreator: dto.decision === 'REJECTED' || !(await this.sendsItself(doc)),
      });
      const status = dto.decision === 'APPROVED' ? 'APPROVED' : 'REJECTED';
      const after = await this.documents.setStatus(id, status);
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

  /**
   * Moves the stock to transit, once the transfer is approved. A DRAFT (no approval rule was active when
   * it was written) was approved by nobody, so only somebody who may approve can send it.
   */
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
    if (doc.status === 'DRAFT')
      await this.access.require('transfers.approve', { factoryId: doc.factoryId });
    return this.tx.run(async () => {
      await lockUnchanged(this.documents, doc);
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
      const { movements } = await this.stock.startTransit({
        documentId: id,
        rollIds,
        items,
        userId,
      });
      // Kept on the document: the roll's own length changes once it arrives short or is used.
      const lineIds = doc.lines.map((l) => l.id);
      for (const m of movements)
        if (m.rollId)
          await this.docLines.setRollTransit(lineIds, m.rollId, {
            sentLength: m.qty.abs().toString(),
          });
      const after = await this.documents.setStatus(id, 'SENT');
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
      const before = await this.lockForArrival(id);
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
      // Received adds up over several arrivals; what was sent never changes.
      const touched = new Set<string>();
      for (const m of result.movements.filter((x) => x.rollId)) {
        const line = before.lines.find((l) => l.rolls.some((r) => r.rollId === m.rollId));
        const row = line?.rolls.find((r) => r.rollId === m.rollId);
        if (!line || !row) continue;
        touched.add(line.id);
        await this.docLines.setRollTransit([line.id], m.rollId!, {
          sentLength: (row.sentLength ?? row.roll!.remainingLength).toString(),
          receivedLength: new Decimal(String(row.receivedLength ?? 0))
            .plus(m.qty.toString())
            .toString(),
        });
      }
      for (const i of dto.items ?? []) {
        const line = before.lines.find((l) => l.itemId === i.itemId);
        if (!line) continue;
        touched.add(line.id);
        await this.docLines.setReceivedQty(
          line.id,
          new Decimal(String(line.qtyReceived ?? 0)).plus(i.qty).toString(),
        );
      }
      const open = openLines((await this.transfers.getDetail(id)).lines);
      // "Found later" was the answer to the previous gap; if it is still short, ask again.
      for (const l of open)
        if (touched.has(l.id) && l.diffDecision) await this.docLines.clearDifferenceDecision(l.id);
      const after = await this.documents.setStatus(
        id,
        open.length > 0 ? 'RECEIVED_WITH_DIFF' : 'RECEIVED',
      );
      await this.audit.record({
        action: 'transfers.receive',
        entityType: 'Document',
        entityId: id,
        factoryId: doc.factoryId,
        before: { status: before.status },
        after: {
          status: after.status,
          differences: result.differences.length,
          missing: result.missingRolls.length,
        },
      });
      await (open.length > 0
        ? this.tellCreator(doc, 'received', 'وصل ناقص', 'arrived short')
        : this.tellCreator(doc, 'received', 'وصل كامل', 'arrived in full'));
      return this.full(id);
    });
  }

  /** Reads the transfer again under a lock, so two people cannot receive or decide it at once. */
  private async lockForArrival(id: string, only?: 'RECEIVED_WITH_DIFF') {
    await this.documents.lockById(id);
    const doc = await this.transfers.getDetail(id);
    if (only ? doc.status !== only : !['SENT', 'RECEIVED_WITH_DIFF'].includes(doc.status))
      throw only
        ? badRequest(
            'NO_DIFF',
            'لا يوجد فرق مفتوح على هذا المستند',
            { status: doc.status },
            'There is no open difference on this document',
          )
        : badRequest(
            'NOT_READY_TO_RECEIVE',
            'المستند مش في الطريق',
            { status: doc.status },
            'The document is not in transit',
          );
    return doc;
  }

  /**
   * The owner's decision on what did not arrive. Until then it stays in transit.
   * LOST writes it off; SENT_BACK returns it to the source warehouse; FOUND_LATER leaves it in transit
   * for receive() to be called again. Without a line, the decision covers every open line.
   */
  async resolve(id: string, dto: ResolveTransferDiffDto) {
    const userId = this.ctx.requireUserId();
    const doc = await this.load(id);
    await this.access.require('transfers.decide_diff', { factoryId: doc.factoryId });
    return this.tx.run(async () => {
      const before = await this.lockForArrival(id, 'RECEIVED_WITH_DIFF');
      const lines = openLines(before.lines).filter(
        (l) =>
          (!dto.lineId || l.id === dto.lineId) &&
          (!dto.rollRowId || l.rolls.some((r) => r.id === dto.rollRowId)),
      );
      if (lines.length === 0)
        throw badRequest(
          'NO_DIFF',
          'لا يوجد فرق مفتوح على هذا المستند',
          { status: before.status },
          'There is no open difference on this document',
        );
      await this.settle(before, lines, dto.decision, userId);
      for (const l of lines) await this.docLines.saveDifferenceDecision(l.id, dto.decision, userId);

      const open = openLines((await this.transfers.getDetail(id)).lines);
      const after = await this.documents.setStatus(
        id,
        open.length > 0 ? 'RECEIVED_WITH_DIFF' : 'RECEIVED',
      );
      await this.audit.record({
        action: 'transfers.decide_diff',
        entityType: 'Document',
        entityId: id,
        factoryId: doc.factoryId,
        before: {
          status: before.status,
          lines: lines.map((l) => ({ lineId: l.id, decision: l.diffDecision })),
        },
        after: {
          status: after.status,
          decision: dto.decision,
          reason: dto.reason ?? null,
          lines: lines.map((l) => ({ lineId: l.id, missing: outstandingOf(l).toString() })),
        },
      });
      await this.tellCreator(
        doc,
        'resolved',
        'اتاخد قرار في الناقص منه',
        'has a decision on what is missing',
      );
      return this.full(id);
    });
  }

  /** The stock side of a decision. */
  private async settle(
    doc: TransferDetail,
    lines: TransferDetail['lines'],
    decision: ResolveTransferDiffDto['decision'],
    userId: string,
  ): Promise<void> {
    if (decision === 'FOUND_LATER') return;
    const rolls = lines.flatMap((l) => l.rolls).filter((r) => !!r.rollId);
    const quantities = lines.filter((l) => l.rolls.length === 0);
    if (decision === 'LOST') {
      await this.stock.writeOffTransit({
        documentId: doc.id,
        fromWarehouseId: doc.warehouseId!,
        rollIds: rolls.map((r) => r.rollId!),
        itemIds: quantities.map((l) => l.itemId),
        userId,
      });
      return;
    }
    if (rolls.some((r) => r.receivedLength != null))
      throw badRequest(
        'CANNOT_SEND_BACK_PART',
        'التوب وصل ناقص، فالجزء الناقص مينفعش يرجع لوحده. اختار فقد أو اتلقى بعدين',
        undefined,
        'The roll arrived short, so its missing part cannot go back by itself. Choose lost or found later',
      );
    await this.stock.endTransit({
      documentId: doc.id,
      toWarehouseId: doc.warehouseId!,
      received: {
        rolls: rolls.map((r) => ({ rollId: r.rollId! })),
        items: quantities.map((l) => ({ itemId: l.itemId, qty: outstandingOf(l) })),
      },
      userId,
    });
  }

  private async full(id: string) {
    const doc = await this.transfers.getDetail(id);
    return { ...doc, docNo: docNoOf(doc) };
  }

  async pdf(id: string): Promise<Buffer> {
    const doc = await this.load(id);
    await this.requireEitherEnd(doc);
    const settings = await this.settings.getAll();
    const printedBy = await this.users.findArabicName(this.ctx.requireUserId());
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
      rolls: l.rolls.map((r) => Number(r.sentLength ?? r.roll?.remainingLength ?? 0)),
      totalMeters:
        l.rolls.length > 0
          ? l.rolls.reduce((s, r) => s + Number(r.sentLength ?? r.roll?.remainingLength ?? 0), 0)
          : Number(l.qtySent ?? 0),
      unit: l.item.base.stockUnit,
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
      printedBy: printedBy ?? '',
      printedAt: cairoDateTime(new Date()),
      copies: parseCopies(settings['print.copies.TRANSFER']),
      sizes,
      doc: {
        number: docNoOf(doc) ?? '—',
        paperSerialNo: doc.paperSerialNo,
        date: cairoDate(doc.createdAt),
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
