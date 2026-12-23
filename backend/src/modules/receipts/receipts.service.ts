import { Injectable } from '@nestjs/common';
import type { Document, Prisma } from '@prisma/client';
import Decimal from 'decimal.js';
import { mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { categoryClass, WAREHOUSE_KINDS_FOR_CLASS } from '../../common/enums';
import { badRequest, conflict, notFound } from '../../common/errors';
import { RequestContext } from '../../common/request-context';
import { fabricOwnerLabel } from '../../common/fabric-code';
import { resolveRollLength } from '../../common/roll-length';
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

@Injectable()
export class ReceiptsService {
  constructor(
    private readonly tx: TransactionManager,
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

  /** A draft has a temporary negative number (same `draft_doc_seq` convention as opening balances): `docNoOf` hides it. */
  private async nextDraftNumber(): Promise<number> {
    const [{ n }] = await this.tx.client.$queryRaw<
      { n: bigint }[]
    >`SELECT nextval('draft_doc_seq') AS n`;
    return -Number(n);
  }

  // ───────────────────────────── reads ─────────────────────────────

  async list(q: ReceiptListQuery) {
    const userId = this.ctx.requireUserId();
    const scope = await loadScope(this.warehouses, this.perms, userId, [
      'receipts.create',
      'receipts.confirm',
      'stock.view',
    ]);
    const page = Math.max(1, Number(q.page ?? '1') || 1);
    const where: Prisma.DocumentWhereInput = {
      type: 'RECEIPT',
      warehouseId: {
        in: q.warehouseId
          ? [q.warehouseId].filter((w) => scope.byId.has(w))
          : [...scope.byId.keys()],
      },
      ...(q.factoryId ? { factoryId: q.factoryId } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.supplierId ? { supplierId: q.supplierId } : {}),
      ...(q.customerId ? { customerId: q.customerId } : {}),
      ...(q.q
        ? {
            OR: [
              { supplierInvoiceNo: { contains: q.q, mode: 'insensitive' } },
              { containerNo: { contains: q.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    // Drafts are only visible to their own creator.
    const visibility: Prisma.DocumentWhereInput = {
      OR: [{ status: { not: 'DRAFT' } }, { createdById: userId }],
    };
    const [rows, total] = await Promise.all([
      this.tx.client.document.findMany({
        where: { AND: [where, visibility] },
        include: this.include(),
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * 50,
        take: 50,
      }),
      this.tx.client.document.count({ where: { AND: [where, visibility] } }),
    ]);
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

  private include() {
    return {
      factory: true,
      warehouse: true,
      supplier: true,
      customer: true,
      createdBy: { select: { id: true, fullNameAr: true, fullNameEn: true } },
      confirmedBy: { select: { id: true, fullNameAr: true, fullNameEn: true } },
      returnedBy: { select: { id: true, fullNameAr: true, fullNameEn: true } },
      shortageDecision: {
        include: { decidedBy: { select: { id: true, fullNameAr: true, fullNameEn: true } } },
      },
      lines: {
        include: {
          item: {
            include: {
              base: { include: { category: true, stockUnit: true, purchaseUnit: true } },
              color: true,
              customer: true,
              design: true,
            },
          },
          rolls: { include: { roll: true } },
          location: true,
        },
      },
    } satisfies Prisma.DocumentInclude;
  }

  private async load(id: string) {
    const doc = await this.tx.client.document.findUnique({
      where: { id },
      include: this.include(),
    });
    if (!doc || doc.type !== 'RECEIPT') throw notFound('المستند غير موجود', 'Receipt not found');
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
      const draftNumber = await this.nextDraftNumber();
      const doc = await this.tx.client.document.create({
        data: {
          type: 'RECEIPT',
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
          status: 'DRAFT',
          year: cairoYear(new Date()),
          number: draftNumber,
          createdById: userId,
        },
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
      const before = { status: doc.status };
      const after = await this.tx.client.document.update({
        where: { id },
        data: {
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
        },
      });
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
    await this.tx.client.documentLineRoll.deleteMany({ where: { line: { documentId } } });
    await this.tx.client.documentLine.deleteMany({ where: { documentId } });
    let lineNo = 1;
    for (const l of lines ?? []) {
      const line = await this.tx.client.documentLine.create({
        data: {
          documentId,
          lineNo: lineNo++,
          itemId: l.itemId,
          locationId: l.locationId ?? null,
          notes: l.notes ?? null,
          qtyInvoicedPurchaseUnit: l.qtyInvoicedPurchaseUnit ?? null,
          qtyActualPurchaseUnit: l.qtyActualPurchaseUnit ?? null,
        },
      });
      if (l.rolls?.length) {
        const item = await this.tx.client.item.findUnique({
          where: { id: l.itemId },
          select: { design: { select: { metersPerKg: true } } },
        });
        for (const r of l.rolls) {
          const resolved = resolveRollLength(r, item?.design?.metersPerKg);
          await this.tx.client.documentLineRoll.create({
            data: {
              lineId: line.id,
              lot: r.lot ?? null,
              supplierLength: r.supplierLength ?? null,
              actualLength: resolved.actualLength,
              weightKg: resolved.weightKg,
              locationId: r.locationId ?? null,
            },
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

    const warehouse = await this.tx.client.warehouse.findUniqueOrThrow({
      where: { id: doc.warehouseId! },
    });
    await this.validateSubmission(doc, warehouse, dto);

    return this.tx.run(async () => {
      let number = doc.number;
      let year = doc.year;
      if (doc.number <= 0) {
        const n = await this.numbering.next(doc.factoryId, 'RECEIPT', new Date());
        number = n.number;
        year = n.year;
      }
      const resubmitted = doc.status === 'RETURNED';
      const submitted = await this.tx.client.document.update({
        where: { id },
        data: {
          number,
          year,
          status: 'PENDING_CONFIRM',
          returnedReason: null,
          returnedAt: null,
          returnedById: null,
        },
      });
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

    const lines = await this.tx.client.documentLine.findMany({
      where: { documentId: doc.id },
      include: {
        rolls: true,
        item: {
          include: { base: { include: { category: true, stockUnit: true, purchaseUnit: true } } },
        },
      },
    });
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
      if (line.item.base.category.trackingMode === 'ROLL') {
        if (line.rolls.length === 0)
          throw badRequest(
            'NO_ROLLS',
            `أضف توبًا واحدًا على الأقل للصنف ${line.item.code}`,
            undefined,
            `Add at least one roll for item ${line.item.code}`,
          );
        for (const r of line.rolls) {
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
    const dup = await this.tx.client.document.findFirst({
      where: {
        id: { not: doc.id },
        type: 'RECEIPT',
        status: { not: 'REVERSED' },
        supplierInvoiceNo: { equals: doc.supplierInvoiceNo ?? undefined, mode: 'insensitive' },
        ...(doc.supplierId ? { supplierId: doc.supplierId } : { customerId: doc.customerId }),
      },
    });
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
      const locked = await this.tx.client.$queryRaw<
        { id: string; status: string }[]
      >`SELECT id, status FROM documents WHERE id = ${id}::uuid FOR UPDATE`;
      if (locked[0].status !== 'PENDING_CONFIRM')
        throw conflict(
          'NOT_PENDING',
          'المستند ليس في انتظار التأكيد',
          { status: locked[0].status },
          'The document is not awaiting confirmation',
        );
      const current = await this.tx.client.document.findUniqueOrThrow({ where: { id } });
      return this.postReceipt(current, userId);
    });
  }

  /** Posts the measured/counted quantities through StockEngine, computes the shortage, and closes or opens the shortage approval. */
  private async postReceipt(doc: Document, confirmerId: string) {
    const lines = await this.tx.client.documentLine.findMany({
      where: { documentId: doc.id },
      orderBy: { itemId: 'asc' },
      include: { rolls: { orderBy: { id: 'asc' } }, item: { include: { base: true } } },
    });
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
            actualLength: r.actualLength!,
            locationId: r.locationId ?? line.locationId,
          })),
          userId: confirmerId,
        });
        for (const [i, r] of line.rolls.entries()) {
          await this.tx.client.documentLineRoll.update({
            where: { id: r.id },
            data: { rollId: rolls[i].id },
          });
          if (r.supplierLength && D(r.actualLength!).lt(D(r.supplierLength))) {
            const shortage = D(r.supplierLength).minus(D(r.actualLength!));
            shortages.push({
              itemId: line.itemId,
              itemCode: line.item.code,
              kind: 'ROLL',
              rollId: rolls[i].id,
              rollLot: r.lot,
              expected: r.supplierLength.toString(),
              actual: r.actualLength!.toString(),
              shortage: shortage.toString(),
            });
          }
        }
      } else {
        const qty = toStockUnits(line.item.base, line.qtyActualPurchaseUnit!);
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
    const posted = await this.tx.client.document.update({
      where: { id: doc.id },
      data: {
        status,
        confirmedAt: new Date(),
        confirmedById: confirmerId,
        postedAt: new Date(),
        postedById: confirmerId,
      },
    });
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
          titleAr: 'عجز في استلام',
          titleEn: 'Receipt shortage',
        });
      }
    }
    await this.notifications.notify([doc.createdById], {
      type: 'receipt.confirmed',
      documentId: doc.id,
      titleAr: 'اتأكد',
      titleEn: 'Confirmed',
    });
    return posted;
  }

  private async whoCanDecideShortage(factoryId: string): Promise<string[]> {
    const users = await this.tx.client.user.findMany({
      where: { isActive: true },
      select: { id: true },
    });
    const out: string[] = [];
    for (const u of users) {
      if (await this.perms.can(u.id, 'receipts.decide_shortage', { factoryId })) out.push(u.id);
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
      const after = await this.tx.client.document.update({
        where: { id },
        data: {
          status: 'RETURNED',
          returnedReason: dto.reason,
          returnedAt: new Date(),
          returnedById: userId,
        },
      });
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
        titleAr: 'تم إرجاع الاستلام',
        titleEn: 'Receipt returned',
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
    const approval = await this.tx.client.approval.findFirst({
      where: { documentId: id, decision: 'PENDING' },
    });
    if (!approval)
      throw notFound('لا يوجد طلب اعتماد مفتوح لهذا المستند', 'No open approval for this document');

    const shortageSnapshot = await this.buildShortageSnapshot(doc.id);
    return this.tx.run(async () => {
      await this.approvals.decide({
        approvalId: approval.id,
        decision: 'APPROVED',
        reason: dto.claimNote ?? null,
      });
      await this.tx.client.shortageDecision.create({
        data: {
          documentId: id,
          decision: dto.decision,
          shortageSnapshot: shortageSnapshot as unknown as Prisma.InputJsonValue,
          claimNote: dto.claimNote ?? null,
          decidedById: userId,
          decidedAt: new Date(),
          viaDelegation: this.ctx.viaDelegation,
        },
      });
      const after = await this.tx.client.document.update({
        where: { id },
        data: { status: 'CLOSED' },
      });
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
    const lines = await this.tx.client.documentLine.findMany({
      where: { documentId },
      include: { rolls: true, item: true },
    });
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
      const draftNumber = await this.nextDraftNumber();
      const rev = await this.tx.client.document.create({
        data: {
          type: 'REVERSAL',
          factoryId: doc.factoryId,
          warehouseId: doc.warehouseId,
          reversesDocumentId: doc.id,
          reason: dto.reason,
          status: 'POSTED',
          year: cairoYear(new Date()),
          number: draftNumber,
          createdById: userId,
          postedAt: new Date(),
          postedById: userId,
        },
      });
      const n = await this.numbering.next(doc.factoryId, 'REVERSAL', new Date());
      await this.tx.client.document.update({
        where: { id: rev.id },
        data: { number: n.number, year: n.year },
      });
      await this.engine.reverse({ originalDocumentId: doc.id, reversalDocumentId: rev.id, userId });
      const after = await this.tx.client.document.update({
        where: { id: doc.id },
        data: { status: 'REVERSED' },
      });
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

  // ───────────────────────────── attachments ─────────────────────────────

  static readonly MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
  static readonly ALLOWED_ATTACHMENT_TYPES = ['image/jpeg', 'image/png', 'application/pdf'];
  private readonly uploadsDir = join(process.cwd(), 'uploads', 'receipts');

  async addAttachment(
    documentId: string,
    file: { originalname: string; mimetype: string; size: number; buffer: Buffer },
  ) {
    const userId = this.ctx.requireUserId();
    const doc = await this.load(documentId);
    await this.access.require('receipts.create', {
      factoryId: doc.factoryId,
      warehouseId: doc.warehouseId ?? undefined,
    });
    if (!ReceiptsService.ALLOWED_ATTACHMENT_TYPES.includes(file.mimetype))
      throw badRequest(
        'INVALID_FILE_TYPE',
        'نوع الملف غير مسموح (JPEG أو PNG أو PDF فقط)',
        undefined,
        'File type not allowed (JPEG, PNG or PDF only)',
      );
    if (file.size > ReceiptsService.MAX_ATTACHMENT_BYTES)
      throw badRequest(
        'FILE_TOO_LARGE',
        'حجم الملف أكبر من 10 ميجابايت',
        undefined,
        'The file is larger than 10 MB',
      );
    await mkdir(this.uploadsDir, { recursive: true });
    const key = `${randomUUID()}-${file.originalname}`.replace(/[^\w.-]/g, '_');
    await writeFile(join(this.uploadsDir, key), file.buffer);
    return this.tx.client.attachment.create({
      data: {
        entityType: 'Document',
        entityId: documentId,
        storageKey: key,
        fileName: file.originalname,
        mimeType: file.mimetype,
        sizeBytes: file.size,
        uploadedById: userId,
      },
    });
  }

  async listAttachments(documentId: string) {
    const doc = await this.load(documentId);
    await this.access.requireAny(['receipts.create', 'receipts.confirm', 'stock.view'], {
      factoryId: doc.factoryId,
      warehouseId: doc.warehouseId ?? undefined,
    });
    return this.tx.client.attachment.findMany({
      where: { entityType: 'Document', entityId: documentId },
      orderBy: { createdAt: 'desc' },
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
        rolls: isRoll ? l.rolls.map((r) => Number(r.actualLength ?? 0)) : [],
        totalMeters: isRoll
          ? l.rolls.reduce((s, r) => s.plus(D(r.actualLength ?? 0)), new Decimal(0)).toNumber()
          : D(l.qtyActualPurchaseUnit ?? 0).toNumber(),
        notes: l.notes ?? undefined,
      };
    });
    await this.audit.recordStandalone({
      action: 'receipts.create',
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
    return this.documentPdf.renderFabricReceipt({
      company: {
        legalNameAr: settings['company.legalNameAr'],
        addressAr: doc.factory.addressAr ?? doc.factory.nameAr,
      },
      printedBy: printer?.fullNameAr ?? '',
      printedAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
      copies: parseCopies(settings['print.copies.RECEIPT']),
      doc: {
        number: docNoOf(doc) ?? '—',
        paperSerialNo: doc.paperSerialNo,
        date: doc.createdAt.toISOString().slice(0, 10),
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
