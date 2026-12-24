import { Injectable } from '@nestjs/common';
import type { Document } from '@prisma/client';
import Decimal from 'decimal.js';
import { cairoDate, cairoDateTime } from '../../common/cairo-time';
import { categoryClass, WAREHOUSE_KINDS_FOR_CLASS } from '../../common/enums';
import { badRequest, conflict, notFound } from '../../common/errors';
import { RequestContext } from '../../common/request-context';
import { fabricOwnerLabel } from '../../common/fabric-code';
import { lengthOfWeight, resolveRollLength } from '../../common/roll-length';
import { toStockUnits } from '../../common/units';
import { TransactionManager } from '../../prisma/transaction-manager';
import { ApprovalService } from '../approvals/approval.service';
import { AuditService } from '../audit/audit.service';
import { NotificationService } from '../notifications/notification.service';
import { AccessService } from '../rbac/access.service';
import { PermissionService } from '../rbac/permission.service';
import { StockEngine } from '../stock/stock.engine';
import { DocumentPdfService } from '../documents/document-pdf.service';
import { NumberingService, cairoYear } from '../documents/numbering/numbering.service';
import { parseCopies } from '../documents/print-copies';
import { SettingsService } from '../settings/settings.service';
import { docNoOf, loadScope } from '../stock/stock-view';
import type {
  CreateReceiptDto,
  ReceiptListQuery,
  ReturnReceiptDto,
  ReverseReceiptDto,
  ShortageDecisionDto,
  SubmitReceiptDto,
  UpdateReceiptDto,
} from './receipts.dto';
import { WarehouseRepository } from '../structure/warehouse.repository';
import { ReceiptRepository, type ReceiptHeader } from './receipt.repository';
import { DocumentRepository } from '../documents/document.repository';
import { lockUnchanged } from '../documents/lock-unchanged';
import { DocumentLineRepository } from '../documents/document-line.repository';
import { ItemRepository } from '../catalog/item.repository';
import { CustomerFabricOrderRepository } from '../fabric/customer-fabric-order.repository';
import { UserRepository } from '../users/user.repository';
import { ApprovalRepository } from '../approvals/approval.repository';

const D = (v: Decimal.Value) => new Decimal(v);

export interface ShortageLine {
  itemId: string;
  itemCode: string;
  kind: 'ROLL' | 'QTY';
  rollId?: string;
  rollLot?: string | null;
  expected: string;
  actual: string;
  shortage: string;
}

const headerOf = (dto: CreateReceiptDto | UpdateReceiptDto): ReceiptHeader => ({
  factoryId: dto.factoryId,
  warehouseId: dto.warehouseId,
  supplierId: dto.supplierId ?? null,
  customerId: dto.customerId ?? null,
  supplierInvoiceNo: dto.supplierInvoiceNo ?? null,
  containerNo: dto.containerNo ?? null,
  paperSerialNo: dto.paperSerialNo ?? null,
  supplierDeliveryNo: dto.supplierDeliveryNo ?? null,
  customerFabricOrderId: dto.customerFabricOrderId ?? null,
  notes: dto.notes ?? null,
});

@Injectable()
export class ReceiptsService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly receipts: ReceiptRepository,
    private readonly documents: DocumentRepository,
    private readonly lines: DocumentLineRepository,
    private readonly items: ItemRepository,
    private readonly fabricOrders: CustomerFabricOrderRepository,
    private readonly users: UserRepository,
    private readonly approvalRows: ApprovalRepository,
    private readonly warehouses: WarehouseRepository,
    private readonly access: AccessService,
    private readonly perms: PermissionService,
    private readonly audit: AuditService,
    private readonly ctx: RequestContext,
    private readonly engine: StockEngine,
    private readonly numbering: NumberingService,
    private readonly approvals: ApprovalService,
    private readonly notifications: NotificationService,
    private readonly settings: SettingsService,
    private readonly documentPdf: DocumentPdfService,
  ) {}

  // ───────────────────────────── reads ─────────────────────────────

  async list(q: ReceiptListQuery) {
    const userId = this.ctx.requireUserId();
    const scope = await loadScope(this.warehouses, this.perms, userId, [
      'receipts.create',
      'receipts.confirm',
      'stock.view',
    ]);
    const page = Math.max(1, Number(q.page ?? '1') || 1);
    // Drafts are only visible to their own creator.
    const { rows, total } = await this.receipts.findPage(
      {
        warehouseIds: q.warehouseId
          ? [q.warehouseId].filter((w) => scope.byId.has(w))
          : [...scope.byId.keys()],
        factoryId: q.factoryId,
        status: q.status,
        supplierId: q.supplierId,
        customerId: q.customerId,
        search: q.q,
      },
      userId,
      page,
    );
    return { items: rows.map((d) => this.withDocNo(d)), total, page, pageSize: 50 };
  }

  async get(id: string) {
    const doc = await this.load(id);
    await this.access.requireAny(['receipts.create', 'receipts.confirm', 'stock.view'], {
      factoryId: doc.factoryId,
      warehouseId: doc.warehouseId ?? undefined,
    });
    if (doc.status === 'DRAFT' && doc.createdById !== this.ctx.userId)
      throw notFound('المستند غير موجود', 'Document not found');
    return this.withDocNo(doc);
  }

  private withDocNo<
    T extends {
      type: string;
      year: number;
      number: number;
      status: string;
      factory?: { code: string } | null;
    },
  >(doc: T): T & { docNo: string | null } {
    return { ...doc, docNo: docNoOf(doc) };
  }

  private async load(id: string) {
    const doc = await this.receipts.findDetail(id);
    if (!doc) throw notFound('المستند غير موجود', 'Receipt not found');
    return doc;
  }

  // ───────────────────────────── draft create / update ─────────────────────────────

  async create(dto: CreateReceiptDto) {
    const userId = this.ctx.requireUserId();
    await this.access.require('receipts.create', {
      factoryId: dto.factoryId,
      warehouseId: dto.warehouseId,
    });
    return this.tx.run(async () => {
      const draftNumber = await this.documents.nextDraftNumber();
      const doc = await this.receipts.createDraft(headerOf(dto), {
        year: cairoYear(new Date()),
        number: draftNumber,
        createdById: userId,
      });
      await this.replaceLines(doc.id, dto.lines ?? []);
      await this.audit.record({
        action: 'receipts.create',
        entityType: 'Document',
        entityId: doc.id,
        factoryId: doc.factoryId,
        before: null,
        after: { status: doc.status },
      });
      return doc;
    });
  }

  async update(id: string, dto: UpdateReceiptDto) {
    const userId = this.ctx.requireUserId();
    const doc = await this.load(id);
    await this.access.require('receipts.create', {
      factoryId: doc.factoryId,
      warehouseId: doc.warehouseId ?? undefined,
    });
    if (doc.createdById !== userId)
      throw conflict(
        'NOT_CREATOR',
        'المستند ليس من إنشائك',
        undefined,
        'You did not create this document',
      );
    if (doc.status !== 'DRAFT' && doc.status !== 'RETURNED')
      throw conflict(
        'NOT_EDITABLE',
        'لا يمكن تعديل المستند في هذه الحالة',
        { status: doc.status },
        'The document cannot be edited in this status',
      );
    return this.tx.run(async () => {
      await lockUnchanged(this.documents, doc);
      const before = { status: doc.status };
      const after = await this.receipts.updateHeader(id, headerOf(dto));
      await this.replaceLines(id, dto.lines ?? []);
      await this.audit.record({
        action: 'receipts.create',
        entityType: 'Document',
        entityId: id,
        factoryId: after.factoryId,
        before,
        after: { status: after.status },
      });
      return after;
    });
  }

  private async replaceLines(documentId: string, lines: CreateReceiptDto['lines'] & object) {
    await this.receipts.deleteLines(documentId);
    let lineNo = 1;
    for (const l of lines ?? []) {
      const line = await this.lines.create({
        documentId,
        lineNo: lineNo++,
        itemId: l.itemId,
        locationId: l.locationId ?? null,
        notes: l.notes ?? null,
        qtyInvoicedPurchaseUnit: l.qtyInvoicedPurchaseUnit ?? null,
        qtyActualPurchaseUnit: l.qtyActualPurchaseUnit ?? null,
      });
      if (l.rolls?.length) {
        const metersPerKg = await this.items.findMetersPerKg(l.itemId);
        for (const r of l.rolls) {
          const resolved = resolveRollLength(r, metersPerKg);
          await this.lines.addRoll({
            lineId: line.id,
            lot: r.lot ?? null,
            supplierLength: r.supplierLength ?? null,
            actualLength: resolved.actualLength,
            weightKg: resolved.weightKg,
            locationId: r.locationId ?? null,
          });
        }
      }
    }
  }

  // ───────────────────────────── submit ─────────────────────────────

  async submit(id: string, dto: SubmitReceiptDto) {
    const userId = this.ctx.requireUserId();
    const doc = await this.load(id);
    await this.access.require('receipts.create', {
      factoryId: doc.factoryId,
      warehouseId: doc.warehouseId ?? undefined,
    });
    if (doc.createdById !== userId)
      throw conflict(
        'NOT_CREATOR',
        'المستند ليس من إنشائك',
        undefined,
        'You did not create this document',
      );
    if (doc.status !== 'DRAFT' && doc.status !== 'RETURNED')
      throw conflict(
        'NOT_SUBMITTABLE',
        'لا يمكن تقديم المستند في هذه الحالة',
        { status: doc.status },
        'The document cannot be submitted in this status',
      );

    const warehouse = await this.warehouses.getById(doc.warehouseId!);
    await this.validateSubmission(doc, warehouse, dto);

    return this.tx.run(async () => {
      await lockUnchanged(this.documents, doc);
      let number = doc.number;
      let year = doc.year;
      if (doc.number <= 0) {
        const n = await this.numbering.next(doc.factoryId, 'RECEIPT', new Date());
        number = n.number;
        year = n.year;
      }
      const resubmitted = doc.status === 'RETURNED';
      const submitted = await this.receipts.markSubmitted(id, number, year);
      await this.audit.record({
        action: 'receipts.submit',
        entityType: 'Document',
        entityId: id,
        factoryId: doc.factoryId,
        before: { status: doc.status },
        after: { status: 'PENDING_CONFIRM', resubmitted },
      });

      // A role-held receipts.confirm (a real manager, not a one-off override) lets the recorder
      // post in the same step: there is no separate confirmer to wait for.
      const grant = await this.perms.can(userId, 'receipts.confirm', {
        factoryId: doc.factoryId,
        warehouseId: doc.warehouseId ?? undefined,
      });
      if (grant && grant.sources.some((s) => s.kind === 'role')) {
        return this.postReceipt(submitted, userId);
      }
      return submitted;
    });
  }

  private async validateSubmission(
    doc: Document,
    warehouse: { kind: string; id: string },
    dto: SubmitReceiptDto,
  ) {
    const isCustomerMaterial = warehouse.kind === 'CUSTOMER_MATERIAL';
    if (isCustomerMaterial ? !doc.customerId : !doc.supplierId)
      throw badRequest(
        'PARTY_REQUIRED',
        isCustomerMaterial ? 'العميل مطلوب' : 'المورد مطلوب',
        undefined,
        isCustomerMaterial ? 'A customer is required' : 'A supplier is required',
      );
    if (doc.customerFabricOrderId) {
      const order = await this.fabricOrders.findById(doc.customerFabricOrderId);
      if (order?.customerId !== doc.customerId || order?.factoryId !== doc.factoryId)
        throw conflict(
          'ORDER_MISMATCH',
          'الطلبية مش بتاعة العميل ده في المصنع ده',
          { customerFabricOrderId: doc.customerFabricOrderId },
          'The order is not this customer’s in this factory',
        );
    }
    if (!doc.supplierInvoiceNo?.trim())
      throw badRequest(
        'INVOICE_REQUIRED',
        isCustomerMaterial ? 'رقم الإذن / المرجع مطلوب' : 'رقم فاتورة المورد مطلوب',
        undefined,
        isCustomerMaterial
          ? 'A reference number is required'
          : 'A supplier invoice number is required',
      );
    if ((await this.settings.getAll())['pilot.requirePaperSerial'] && !doc.paperSerialNo?.trim())
      throw badRequest(
        'PAPER_SERIAL_REQUIRED',
        'الرقم المسلسل الورقي مطلوب',
        undefined,
        'The paper serial number is required',
      );

    const lines = await this.receipts.findLinesForValidation(doc.id);
    if (lines.length === 0)
      throw badRequest(
        'NO_LINES',
        'لا توجد أصناف في المستند',
        undefined,
        'The document has no lines',
      );

    for (const line of lines) {
      const cls = categoryClass(line.item.base.category.code, line.item.base.category.trackingMode);
      if (!(WAREHOUSE_KINDS_FOR_CLASS[cls] as readonly string[]).includes(warehouse.kind))
        throw conflict(
          'WAREHOUSE_KIND_MISMATCH',
          `الصنف ${line.item.code} لا يناسب نوع هذا المخزن`,
          { itemId: line.itemId },
          `Item ${line.item.code} does not fit this warehouse kind`,
        );
      // A CUSTOMER_MATERIAL warehouse only accepts items with no customerId, or the receipt's own customer.
      if (isCustomerMaterial && line.item.customerId && line.item.customerId !== doc.customerId)
        throw conflict(
          'ITEM_WRONG_CUSTOMER',
          `الصنف ${line.item.code} خاص بعميل آخر`,
          { itemId: line.itemId },
          `Item ${line.item.code} belongs to a different customer`,
        );
      if (!isCustomerMaterial && line.item.customerId)
        throw conflict(
          'ITEM_OF_CUSTOMER',
          `الصنف ${line.item.code} خامة عميل، ومكانها مخزن خامات العملاء`,
          { itemId: line.itemId },
          `Item ${line.item.code} is a customer's own material; receive it in the customer-material store`,
        );
      if (line.item.base.category.trackingMode === 'ROLL') {
        if (line.rolls.length === 0)
          throw badRequest(
            'NO_ROLLS',
            `أضف توبًا واحدًا على الأقل للصنف ${line.item.code}`,
            undefined,
            `Add at least one roll for item ${line.item.code}`,
          );
        for (const r of line.rolls) {
          // Weighed: its length comes from the design, or later.
          if (r.weightKg) continue;
          if (!r.actualLength || D(r.actualLength).lte(0))
            throw badRequest(
              'INVALID_ROLL_LENGTH',
              'الطول المقاس يجب أن يكون أكبر من صفر',
              undefined,
              'Measured length must be greater than zero',
            );
          if (!r.supplierLength || D(r.supplierLength).lte(0))
            throw badRequest(
              'INVALID_ROLL_LENGTH',
              'طول المورد يجب أن يكون أكبر من صفر',
              undefined,
              'Supplier length must be greater than zero',
            );
        }
      } else {
        if (line.qtyInvoicedPurchaseUnit == null || D(line.qtyInvoicedPurchaseUnit).lt(0))
          throw badRequest(
            'INVALID_QTY',
            `كمية الفاتورة مطلوبة للصنف ${line.item.code}`,
            undefined,
            `Invoiced quantity is required for item ${line.item.code}`,
          );
        if (line.qtyActualPurchaseUnit == null || D(line.qtyActualPurchaseUnit).lt(0))
          throw badRequest(
            'INVALID_QTY',
            `الكمية المعدودة مطلوبة للصنف ${line.item.code}`,
            undefined,
            `Counted quantity is required for item ${line.item.code}`,
          );
      }
    }

    const warnPct = D((await this.settings.getAll())['receipts.lengthWarnPercent']);
    const warnings: string[] = [];
    for (const line of lines) {
      for (const r of line.rolls) {
        if (!r.supplierLength || !r.actualLength) continue;
        const sup = D(r.supplierLength);
        if (sup.isZero()) continue;
        const diffPct = D(r.actualLength).minus(sup).abs().div(sup).mul(100);
        if (diffPct.gt(warnPct)) warnings.push(`${line.item.code}: ${r.lot ?? ''}`);
      }
    }
    if (warnings.length > 0 && !dto.lengthWarningAcknowledged)
      throw conflict(
        'LENGTH_WARNING',
        `فرق كبير بين الطول المقاس وطول المورد: ${warnings.join(', ')}`,
        { rolls: warnings },
        `Large difference between the measured and supplier length: ${warnings.join(', ')}`,
      );

    // Duplicate invoice: same supplier/customer + invoice number on another non-reversed receipt.
    const dup = await this.receipts.findSameInvoice(doc);
    if (dup && !dto.duplicateInvoiceOverride)
      throw conflict(
        'DUPLICATE_INVOICE',
        'هذه الفاتورة مسجلة من قبل في مستند استلام آخر',
        { documentId: dup.id },
        'This invoice is already recorded on another receipt',
      );
    if (dup && dto.duplicateInvoiceOverride && !dto.duplicateInvoiceReason)
      throw badRequest(
        'DUPLICATE_REASON_REQUIRED',
        'اكتب سبب استلام تاني على نفس الفاتورة',
        undefined,
        'Give a reason for another delivery on the same invoice',
      );
  }

  // ───────────────────────────── confirm / post ─────────────────────────────

  async confirm(id: string) {
    const userId = this.ctx.requireUserId();
    const doc = await this.load(id);
    await this.access.require('receipts.confirm', {
      factoryId: doc.factoryId,
      warehouseId: doc.warehouseId ?? undefined,
    });
    if (doc.createdById === userId)
      throw conflict(
        'CANNOT_CONFIRM_OWN',
        'لا يمكنك تأكيد استلام أنشأته بنفسك',
        undefined,
        'You cannot confirm a receipt you created yourself',
      );
    return this.tx.run(async () => {
      const locked = await this.documents.lockById(id);
      if (locked?.status !== 'PENDING_CONFIRM')
        throw conflict(
          'NOT_PENDING',
          'المستند ليس في انتظار التأكيد',
          { status: locked?.status },
          'The document is not awaiting confirmation',
        );
      const current = await this.documents.getById(id);
      return this.postReceipt(current, userId);
    });
  }

  /** Weighed rolls whose design got its metres per kilo while the paper waited: their length is known now. */
  private async settleLengths<
    T extends {
      itemId: string;
      rolls: { id: string; actualLength: unknown; weightKg: { toString(): string } | null }[];
    },
  >(lines: T[]): Promise<void> {
    for (const line of lines) {
      const waiting = line.rolls.filter((r) => !r.actualLength && r.weightKg);
      if (waiting.length === 0) continue;
      const metersPerKg = await this.items.findMetersPerKg(line.itemId);
      if (metersPerKg == null) continue;
      for (const r of waiting)
        await this.lines.setRollLength(r.id, lengthOfWeight(r.weightKg!.toString(), metersPerKg));
    }
  }

  /** Posts the measured/counted quantities through StockEngine, computes the shortage, and closes or opens the shortage approval. */
  private async postReceipt(doc: Document, confirmerId: string) {
    await this.settleLengths(await this.receipts.findLinesForPosting(doc.id));
    const lines = await this.receipts.findLinesForPosting(doc.id);
    const shortages: ShortageLine[] = [];

    for (const line of lines) {
      if (line.rolls.length > 0) {
        const rolls = await this.engine.receiveRolls({
          documentId: doc.id,
          lineId: line.id,
          itemId: line.itemId,
          warehouseId: doc.warehouseId!,
          ownerCustomerId: doc.customerId ?? undefined,
          rolls: line.rolls.map((r) => ({
            lot: r.lot,
            supplierLength: r.supplierLength ?? undefined,
            actualLength: r.actualLength,
            weightKg: r.weightKg,
            locationId: r.locationId ?? line.locationId,
          })),
          userId: confirmerId,
        });
        for (const [i, r] of line.rolls.entries()) {
          await this.lines.linkRoll(r.id, rolls[i].id);
          if (r.supplierLength && r.actualLength && D(r.actualLength).lt(D(r.supplierLength))) {
            const shortage = D(r.supplierLength).minus(D(r.actualLength));
            shortages.push({
              itemId: line.itemId,
              itemCode: line.item.code,
              kind: 'ROLL',
              rollId: rolls[i].id,
              rollLot: r.lot,
              expected: r.supplierLength.toString(),
              actual: r.actualLength.toString(),
              shortage: shortage.toString(),
            });
          }
        }
      } else {
        const qty = toStockUnits(line.item.base, line.qtyActualPurchaseUnit!);
        // Pricing, the supplier's account and the customer's order read what arrived in stock units.
        await this.lines.setActualQty(line.id, qty.toFixed(3));
        await this.engine.receiveQty({
          documentId: doc.id,
          lineId: line.id,
          itemId: line.itemId,
          warehouseId: doc.warehouseId!,
          ownerCustomerId: doc.customerId ?? undefined,
          qty,
          userId: confirmerId,
        });
        if (D(line.qtyActualPurchaseUnit!).lt(D(line.qtyInvoicedPurchaseUnit!))) {
          const shortage = D(line.qtyInvoicedPurchaseUnit!).minus(D(line.qtyActualPurchaseUnit!));
          shortages.push({
            itemId: line.itemId,
            itemCode: line.item.code,
            kind: 'QTY',
            expected: line.qtyInvoicedPurchaseUnit!.toString(),
            actual: line.qtyActualPurchaseUnit!.toString(),
            shortage: shortage.toString(),
          });
        }
      }
    }

    const hasShortage = shortages.length > 0;
    const status = hasShortage ? 'SHORTAGE_PENDING' : 'POSTED';
    const posted = await this.receipts.markConfirmed(doc.id, status, confirmerId);
    await this.audit.record({
      action: 'receipts.confirm',
      entityType: 'Document',
      entityId: doc.id,
      factoryId: doc.factoryId,
      before: { status: doc.status },
      after: { status, shortages: shortages.length },
    });

    if (hasShortage) {
      const approval = await this.approvals.request({
        documentId: doc.id,
        docType: 'RECEIPT',
        factoryId: doc.factoryId,
      });
      if (approval) {
        const deciders = await this.whoCanDecideShortage(doc.factoryId);
        await this.notifications.notify(deciders, {
          type: 'receipt.shortage',
          documentId: doc.id,
          titleAr: `عجز في الاستلام ${docNoOf(doc) ?? ''}`,
          titleEn: `Shortage in receipt ${docNoOf(doc) ?? ''}`,
        });
      }
    }
    await this.notifications.notify([doc.createdById], {
      type: 'receipt.confirmed',
      documentId: doc.id,
      titleAr: `الاستلام ${docNoOf(doc) ?? ''} اتأكد`,
      titleEn: `Receipt ${docNoOf(doc) ?? ''} was confirmed`,
    });
    return posted;
  }

  private async whoCanDecideShortage(factoryId: string): Promise<string[]> {
    const out: string[] = [];
    for (const id of await this.users.findActiveIds()) {
      if (await this.perms.can(id, 'receipts.decide_shortage', { factoryId })) out.push(id);
    }
    return out;
  }

  // ───────────────────────────── return ─────────────────────────────

  async returnToCreator(id: string, dto: ReturnReceiptDto) {
    const userId = this.ctx.requireUserId();
    const doc = await this.load(id);
    await this.access.require('receipts.confirm', {
      factoryId: doc.factoryId,
      warehouseId: doc.warehouseId ?? undefined,
    });
    if (doc.createdById === userId)
      throw conflict(
        'CANNOT_RETURN_OWN',
        'لا يمكنك إرجاع مستند أنشأته بنفسك',
        undefined,
        'You cannot return a document you created yourself',
      );
    if (doc.status !== 'PENDING_CONFIRM')
      throw conflict(
        'NOT_PENDING',
        'المستند ليس في انتظار التأكيد',
        { status: doc.status },
        'The document is not awaiting confirmation',
      );
    return this.tx.run(async () => {
      await lockUnchanged(this.documents, doc);
      const after = await this.receipts.markReturned(id, dto.reason, userId);
      await this.audit.record({
        action: 'receipts.return',
        entityType: 'Document',
        entityId: id,
        factoryId: doc.factoryId,
        before: { status: doc.status },
        after: { status: 'RETURNED', reason: dto.reason },
      });
      await this.notifications.notify([doc.createdById], {
        type: 'receipt.returned',
        documentId: id,
        titleAr: `الاستلام ${docNoOf(doc) ?? ''} رجعلك: ${dto.reason}`,
        titleEn: `Receipt ${docNoOf(doc) ?? ''} came back to you: ${dto.reason}`,
      });
      return after;
    });
  }

  // ───────────────────────────── shortage decision ─────────────────────────────

  async decideShortage(id: string, dto: ShortageDecisionDto) {
    const userId = this.ctx.requireUserId();
    const doc = await this.load(id);
    await this.access.require('receipts.decide_shortage', {
      factoryId: doc.factoryId,
      warehouseId: doc.warehouseId ?? undefined,
    });
    if (doc.status !== 'SHORTAGE_PENDING')
      throw conflict(
        'NOT_SHORTAGE_PENDING',
        'لا يوجد عجز في انتظار قرار',
        { status: doc.status },
        'There is no shortage awaiting a decision',
      );
    const approval = await this.approvalRows.findPendingOfDocument(id);
    if (!approval)
      throw notFound('لا يوجد طلب اعتماد مفتوح لهذا المستند', 'No open approval for this document');

    const shortageSnapshot = await this.buildShortageSnapshot(doc.id);
    return this.tx.run(async () => {
      await this.approvals.decide({
        approvalId: approval.id,
        decision: 'APPROVED',
        reason: dto.claimNote ?? null,
        tellCreator: false,
      });
      await this.notifications.notify([doc.createdById], {
        type: 'result.receipt',
        documentId: id,
        titleAr: `اتاخد قرار في عجز الاستلام ${docNoOf(doc) ?? ''}`,
        titleEn: `The shortage of receipt ${docNoOf(doc) ?? ''} was decided`,
      });
      await this.receipts.createShortageDecision({
        documentId: id,
        decision: dto.decision,
        shortages: shortageSnapshot,
        claimNote: dto.claimNote ?? null,
        decidedById: userId,
        viaDelegation: this.ctx.viaDelegation,
      });
      const after = await this.documents.setStatus(id, 'CLOSED');
      await this.audit.record({
        action: 'receipts.decide_shortage',
        entityType: 'Document',
        entityId: id,
        factoryId: doc.factoryId,
        before: { status: doc.status },
        after: { status: 'CLOSED', decision: dto.decision },
      });
      return after;
    });
  }

  private async buildShortageSnapshot(documentId: string): Promise<ShortageLine[]> {
    const lines = await this.receipts.findLinesWithItem(documentId);
    const shortages: ShortageLine[] = [];
    for (const line of lines) {
      if (line.rolls.length > 0) {
        for (const r of line.rolls) {
          if (r.supplierLength && r.actualLength && D(r.actualLength).lt(D(r.supplierLength))) {
            shortages.push({
              itemId: line.itemId,
              itemCode: line.item.code,
              kind: 'ROLL',
              rollId: r.rollId ?? undefined,
              rollLot: r.lot,
              expected: r.supplierLength.toString(),
              actual: r.actualLength.toString(),
              shortage: D(r.supplierLength).minus(D(r.actualLength)).toString(),
            });
          }
        }
      } else if (
        line.qtyInvoicedPurchaseUnit &&
        line.qtyActualPurchaseUnit &&
        D(line.qtyActualPurchaseUnit).lt(D(line.qtyInvoicedPurchaseUnit))
      ) {
        shortages.push({
          itemId: line.itemId,
          itemCode: line.item.code,
          kind: 'QTY',
          expected: line.qtyInvoicedPurchaseUnit.toString(),
          actual: line.qtyActualPurchaseUnit.toString(),
          shortage: D(line.qtyInvoicedPurchaseUnit).minus(D(line.qtyActualPurchaseUnit)).toString(),
        });
      }
    }
    return shortages;
  }

  // ───────────────────────────── reverse ─────────────────────────────

  async reverse(id: string, dto: ReverseReceiptDto) {
    const userId = this.ctx.requireUserId();
    const doc = await this.load(id);
    await this.access.require('receipts.reverse', {
      factoryId: doc.factoryId,
      warehouseId: doc.warehouseId ?? undefined,
    });
    if (!['POSTED', 'SHORTAGE_PENDING', 'CLOSED'].includes(doc.status))
      throw conflict(
        'NOT_REVERSIBLE',
        'لا يمكن عكس المستند في هذه الحالة',
        { status: doc.status },
        'The document cannot be reversed in this status',
      );
    return this.tx.run(async () => {
      await lockUnchanged(this.documents, doc);
      const n = await this.numbering.next(doc.factoryId, 'REVERSAL', new Date());
      const rev = await this.documents.createReversal(doc, {
        ...n,
        reason: dto.reason,
        byUserId: userId,
      });
      await this.engine.reverse({ originalDocumentId: doc.id, reversalDocumentId: rev.id, userId });
      const after = await this.documents.setStatus(doc.id, 'REVERSED');
      await this.audit.record({
        action: 'receipts.reverse',
        entityType: 'Document',
        entityId: doc.id,
        factoryId: doc.factoryId,
        before: { status: doc.status },
        after: { status: 'REVERSED', reversalDocumentId: rev.id },
      });
      return after;
    });
  }

  // ───────────────────────────── PDF ─────────────────────────────

  async pdf(id: string): Promise<Buffer> {
    const doc = await this.load(id);
    await this.access.requireAny(['receipts.create', 'receipts.confirm', 'stock.view'], {
      factoryId: doc.factoryId,
      warehouseId: doc.warehouseId ?? undefined,
    });
    const settings = await this.settings.getAll();
    const isCustomerMaterial = !!doc.customerId;
    const party = isCustomerMaterial ? doc.customer?.nameAr : doc.supplier?.nameAr;
    const lines = doc.lines.map((l) => {
      const isRoll = l.rolls.length > 0;
      const owner = fabricOwnerLabel(l.item);
      return {
        itemName: `${l.item.base.nameAr} ${l.item.variantNameAr}`,
        owner,
        design: l.item.design
          ? `${String(l.item.design.serialNo).padStart(3, '0')} · ${l.item.designNo ?? ''}`
          : (l.item.designNo ?? undefined),
        color: l.item.color?.nameAr ?? undefined,
        code: l.item.code,
        rolls: l.rolls.filter((r) => r.actualLength).map((r) => Number(r.actualLength)),
        totalMeters: isRoll
          ? l.rolls.reduce((s, r) => s.plus(D(r.actualLength ?? 0)), new Decimal(0)).toNumber()
          : D(l.qtyActualPurchaseUnit ?? 0).toNumber(),
        unit: isRoll ? l.item.base.stockUnit : l.item.base.purchaseUnit,
        notes: [l.notes, weighedNote(l.rolls)].filter(Boolean).join(' · ') || undefined,
      };
    });
    await this.audit.recordStandalone({
      action: 'receipts.print',
      entityType: 'Document',
      entityId: id,
      factoryId: doc.factoryId,
      before: null,
      after: { pdf: true },
    });
    const printedBy = await this.users.findArabicName(this.ctx.requireUserId());
    return this.documentPdf.renderFabricReceipt({
      company: {
        legalNameAr: settings['company.legalNameAr'],
        addressAr: doc.factory.addressAr ?? doc.factory.nameAr,
      },
      printedBy: printedBy ?? '',
      printedAt: cairoDateTime(new Date()),
      copies: parseCopies(settings['print.copies.RECEIPT']),
      doc: {
        number: docNoOf(doc) ?? '—',
        paperSerialNo: doc.paperSerialNo,
        date: cairoDate(doc.createdAt),
        isCustomer: isCustomerMaterial,
        partyName: party ?? '',
        supplierDeliveryNo: doc.supplierDeliveryNo,
        warehouse: doc.warehouse!.nameAr,
        deliveredBy: isCustomerMaterial ? undefined : (party ?? undefined),
        receivedBy: doc.createdBy.fullNameAr,
        approvedBy: doc.confirmedBy?.fullNameAr ?? '',
        notes: doc.notes,
      },
      lines,
    });
  }
}

/** Rolls that came in by weight and have no length yet, as the paper says it. */
function weighedNote(rolls: { actualLength: unknown; weightKg: Decimal.Value | null }[]) {
  const waiting = rolls.filter((r) => !r.actualLength && r.weightKg);
  if (waiting.length === 0) return null;
  const kg = waiting.reduce((s, r) => s.plus(D(r.weightKg!)), new Decimal(0));
  return `${waiting.length} توب بالوزن (${kg.toString()} كجم)، الطول ناقص`;
}
