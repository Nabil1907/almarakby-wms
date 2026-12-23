import { Injectable } from '@nestjs/common';
import type { CustomerType } from '@prisma/client';
import Decimal from 'decimal.js';
import { badRequest, notFound } from '../../common/errors';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { DocumentPdfService } from '../documents/document-pdf.service';
import {
  formatGlobalDocNo,
  GlobalNumberingService,
} from '../documents/numbering/global-numbering.service';
import { parseCopies } from '../documents/print-copies';
import { AccessService } from '../rbac/access.service';
import { SettingsService } from '../settings/settings.service';
import { InvoiceLineResponseDto, InvoiceResponseDto, make } from './invoice-response.dto';
import type { CancelInvoiceDto, CreateInvoiceDto } from './invoices.dto';
import { PricesService } from './prices.service';

const INCLUDE = {
  customer: true,
  salesOrder: true,
  issueDocument: { include: { factory: true, warehouse: true } },
  createdBy: { select: { id: true, fullNameAr: true, fullNameEn: true } },
  lines: { include: { item: { include: { base: true, color: true } } } },
} as const;

/** الفاتورة: exactly one per finished-goods issue. Pieces are never typed by hand — they come
 *  straight from the issue (summed per style-color across its size SKUs); only the price is set
 *  here. Cancelling reopens the issue to "waiting for an invoice" rather than deleting history. */
@Injectable()
export class InvoicesService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly ctx: RequestContext,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly numbering: GlobalNumberingService,
    private readonly prices: PricesService,
    private readonly documentPdf: DocumentPdfService,
    private readonly settings: SettingsService,
  ) {}

  async list(q: { customerId?: string; salesOrderId?: string; status?: string; page?: string }) {
    await this.access.require('sales.invoice');
    const page = Number(q.page ?? 1);
    const where = {
      ...(q.customerId ? { customerId: q.customerId } : {}),
      ...(q.salesOrderId ? { salesOrderId: q.salesOrderId } : {}),
      ...(q.status ? { status: q.status } : {}),
    };
    const [items, total] = await Promise.all([
      this.tx.client.salesInvoice.findMany({
        where,
        include: INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * 50,
        take: 50,
      }),
      this.tx.client.salesInvoice.count({ where }),
    ]);
    return { items: items.map(toResponse), total, page, pageSize: 50 };
  }

  async get(id: string) {
    const inv = await this.load(id);
    await this.access.require('sales.invoice');
    return toResponse(inv);
  }

  private async load(id: string) {
    const inv = await this.tx.client.salesInvoice.findUnique({ where: { id }, include: INCLUDE });
    if (!inv) throw notFound('الفاتورة غير موجودة', 'Invoice not found');
    return inv;
  }

  /** What to pre-fill for one style-color on a new invoice: this customer's last price for it,
   *  else the active price-list entry for their customer type, else empty (the user must type one). */
  async priceSuggestion(itemId: string, customerId: string): Promise<string | null> {
    const customer = await this.tx.client.customer.findUniqueOrThrow({ where: { id: customerId } });
    const last = await this.prices.lastPriceForCustomer(itemId, customerId);
    if (last) return last;
    return this.prices.currentFor(itemId, customer.type as CustomerType);
  }

  /** Every style-color on the issue, with its total pieces summed across size SKUs. */
  private async piecesByStyleColor(issueDocumentId: string): Promise<Map<string, number>> {
    const lines = await this.tx.client.documentLine.findMany({
      where: { documentId: issueDocumentId },
      include: { item: { select: { parentItemId: true } } },
    });
    const byParent = new Map<string, number>();
    for (const l of lines) {
      const parentId = l.item.parentItemId;
      if (!parentId) continue;
      byParent.set(parentId, (byParent.get(parentId) ?? 0) + Number(l.qtyActual ?? 0));
    }
    return byParent;
  }

  async create(dto: CreateInvoiceDto) {
    const userId = this.ctx.requireUserId();
    await this.access.require('sales.invoice');
    const issue = await this.tx.client.document.findUnique({
      where: { id: dto.issueDocumentId },
      include: { invoice: true, salesOrder: true },
    });
    if (!issue || issue.type !== 'FINISHED_ISSUE')
      throw notFound('إذن الصرف غير موجود', 'Issue document not found');
    if (issue.status !== 'POSTED')
      throw badRequest(
        'ISSUE_NOT_POSTED',
        'إذن الصرف لسه مش معتمد',
        undefined,
        'The issue is not posted',
      );
    if (issue.invoice && issue.invoice.status !== 'CANCELLED')
      throw badRequest(
        'ALREADY_INVOICED',
        'الإذن اتعمله فاتورة بالفعل',
        undefined,
        'This issue already has an invoice',
      );
    if (!issue.salesOrderId || !issue.salesOrder)
      throw badRequest(
        'NO_ORDER',
        'إذن الصرف مش مربوط بأوردر',
        undefined,
        'The issue is not linked to an order',
      );

    const piecesByParent = await this.piecesByStyleColor(dto.issueDocumentId);
    if (piecesByParent.size === 0)
      throw badRequest('NO_LINES', 'إذن الصرف فاضي', undefined, 'The issue has no lines');
    const dtoItemIds = new Set(dto.lines.map((l) => l.itemId));
    if (
      dtoItemIds.size !== piecesByParent.size ||
      [...piecesByParent.keys()].some((id) => !dtoItemIds.has(id))
    )
      throw badRequest(
        'LINES_MISMATCH',
        'سطور الفاتورة لازم تطابق إذن الصرف بالظبط',
        undefined,
        'Invoice lines must exactly match the issue',
      );

    const items = await this.tx.client.item.findMany({
      where: { id: { in: [...piecesByParent.keys()] } },
      include: { base: true },
    });
    const itemById = new Map(items.map((i) => [i.id, i]));

    let total = new Decimal(0);
    const lineData = dto.lines.map((l) => {
      const pieces = piecesByParent.get(l.itemId)!;
      const lineTotal = new Decimal(l.unitPrice).times(pieces);
      total = total.plus(lineTotal);
      return { itemId: l.itemId, pieces, unitPrice: l.unitPrice, lineTotal: lineTotal.toFixed(2) };
    });
    void itemById;

    const customerId = issue.salesOrder.customerId;
    const existingId = issue.invoice?.id;

    return this.tx.run(async () => {
      let invoiceId: string;
      let year: number;
      let number: number;
      if (existingId) {
        const existing = await this.tx.client.salesInvoice.findUniqueOrThrow({
          where: { id: existingId },
        });
        year = existing.year;
        number = existing.number;
        invoiceId = existing.id;
        await this.tx.client.salesInvoiceLine.deleteMany({ where: { salesInvoiceId: invoiceId } });
        await this.tx.client.salesInvoice.update({
          where: { id: invoiceId },
          data: { status: 'POSTED', cancelReason: null, date: new Date() },
        });
      } else {
        const next = await this.numbering.next('INVOICE');
        year = next.year;
        number = next.number;
        const created = await this.tx.client.salesInvoice.create({
          data: {
            year,
            number,
            issueDocumentId: dto.issueDocumentId,
            salesOrderId: issue.salesOrderId!,
            customerId,
            status: 'POSTED',
            createdById: userId,
          },
        });
        invoiceId = created.id;
      }
      await this.tx.client.salesInvoiceLine.createMany({
        data: lineData.map((l, i) => ({
          salesInvoiceId: invoiceId,
          lineNo: i + 1,
          itemId: l.itemId,
          pieces: l.pieces,
          unitPrice: l.unitPrice,
          lineTotal: l.lineTotal,
        })),
      });
      await this.audit.record({
        action: 'sales.invoice',
        entityType: 'SalesInvoice',
        entityId: invoiceId,
        before: null,
        after: { docNo: formatGlobalDocNo('I', year, number), total: total.toFixed(2) },
      });
      const full = await this.tx.client.salesInvoice.findUniqueOrThrow({
        where: { id: invoiceId },
        include: INCLUDE,
      });
      return toResponse(full);
    });
  }

  async cancel(id: string, dto: CancelInvoiceDto) {
    const inv = await this.load(id);
    await this.access.require('invoices.cancel');
    if (inv.status === 'CANCELLED')
      throw badRequest(
        'ALREADY_CANCELLED',
        'الفاتورة ملغاة بالفعل',
        undefined,
        'The invoice is already cancelled',
      );
    return this.tx.run(async () => {
      await this.tx.client.salesInvoice.update({
        where: { id },
        data: { status: 'CANCELLED', cancelReason: dto.reason },
      });
      await this.audit.record({
        action: 'invoices.cancel',
        entityType: 'SalesInvoice',
        entityId: id,
        before: { status: inv.status },
        after: { status: 'CANCELLED', reason: dto.reason },
      });
      const full = await this.tx.client.salesInvoice.findUniqueOrThrow({
        where: { id },
        include: INCLUDE,
      });
      return toResponse(full);
    });
  }

  async pdf(id: string): Promise<Buffer> {
    const inv = await this.load(id);
    await this.access.require('sales.invoice');
    const settings = await this.settings.getAll();
    const printer = await this.tx.client.user.findUnique({
      where: { id: this.ctx.requireUserId() },
      select: { fullNameAr: true },
    });
    const setLines = await this.tx.client.salesOrderLine.findMany({
      where: { salesOrderId: inv.salesOrderId, unit: 'SETS' },
      select: { qtySets: true },
    });
    const totalSets = setLines.reduce((s, l) => s + (l.qtySets ?? 0), 0);
    return this.documentPdf.renderInvoice({
      company: {
        legalNameAr: settings['company.legalNameAr'],
        addressAr: inv.issueDocument.factory!.addressAr ?? inv.issueDocument.factory!.nameAr,
      },
      printedBy: printer?.fullNameAr ?? '',
      printedAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
      copies: parseCopies(settings['print.copies.INVOICE']),
      doc: {
        number: formatGlobalDocNo('I', inv.year, inv.number),
        date: inv.date.toISOString().slice(0, 10),
        customer: inv.customer.nameAr,
        issueNo: `${inv.issueDocument.year}/${inv.issueDocument.number}`,
        orderNo: formatGlobalDocNo('O', inv.salesOrder.year, inv.salesOrder.number),
        sets: totalSets > 0 ? String(totalSets) : undefined,
      },
      lines: inv.lines.map((l) => ({
        code: l.item.code,
        itemName: `${l.item.base.nameAr} ${l.item.variantNameAr}`,
        colorName: l.item.color?.nameAr,
        pieces: l.pieces,
        unitPrice: Number(l.unitPrice),
      })),
    });
  }
}

function toResponse(inv: {
  id: string;
  year: number;
  number: number;
  status: string;
  date: Date;
  customerId: string;
  salesOrderId: string;
  issueDocumentId: string;
  cancelReason: string | null;
  lines: {
    id: string;
    itemId: string;
    pieces: number;
    unitPrice: unknown;
    lineTotal: unknown;
    item: {
      base: { nameAr: string; nameEn: string };
      variantNameAr: string;
      variantNameEn: string;
    };
  }[];
}) {
  const total = inv.lines.reduce((s, l) => s.plus(l.lineTotal as never), new Decimal(0));
  return make(InvoiceResponseDto, {
    id: inv.id,
    docNo: formatGlobalDocNo('I', inv.year, inv.number),
    year: inv.year,
    number: inv.number,
    status: inv.status,
    date: inv.date,
    customerId: inv.customerId,
    salesOrderId: inv.salesOrderId,
    issueDocumentId: inv.issueDocumentId,
    cancelReason: inv.cancelReason,
    totalEgp: total.toFixed(2),
    lines: inv.lines.map((l) =>
      make(InvoiceLineResponseDto, {
        id: l.id,
        itemId: l.itemId,
        nameAr: `${l.item.base.nameAr} ${l.item.variantNameAr}`,
        nameEn: `${l.item.base.nameEn} ${l.item.variantNameEn}`,
        pieces: l.pieces,
        unitPrice: l.unitPrice!.toString(),
        lineTotal: l.lineTotal!.toString(),
      }),
    ),
  });
}
