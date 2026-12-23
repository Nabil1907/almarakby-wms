import { Injectable } from '@nestjs/common';
import type { CustomerType } from '@prisma/client';
import Decimal from 'decimal.js';
import { docNoOf } from '../stock/stock-view';
import { cairoDate, cairoDateTime } from '../../common/cairo-time';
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
import { InvoiceRepository } from './invoice.repository';
import { FinishedIssueRepository } from '../finished/finished-issue.repository';
import { SalesOrderRepository } from './sales-order.repository';
import { PartyRepository } from '../parties/party.repository';
import { UserRepository } from '../users/user.repository';

/** الفاتورة: exactly one per finished-goods issue. Pieces are never typed by hand — they come
 *  straight from the issue (summed per style-color across its size SKUs); only the price is set
 *  here. Cancelling reopens the issue to "waiting for an invoice" rather than deleting history. */
@Injectable()
export class InvoicesService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly invoices: InvoiceRepository,
    private readonly finishedIssues: FinishedIssueRepository,
    private readonly orders: SalesOrderRepository,
    private readonly parties: PartyRepository,
    private readonly users: UserRepository,
    private readonly ctx: RequestContext,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly numbering: GlobalNumberingService,
    private readonly prices: PricesService,
    private readonly documentPdf: DocumentPdfService,
    private readonly settings: SettingsService,
  ) {}

  async list(q: { customerId?: string; salesOrderId?: string; status?: string; page?: string }) {
    await this.access.requireAny(['sales.invoice', 'invoices.view']);
    const page = Number(q.page ?? 1);
    const { items, total } = await this.invoices.findPage(q, page);
    return { items: items.map(toResponse), total, page, pageSize: 50 };
  }

  async get(id: string) {
    const inv = await this.load(id);
    await this.access.requireAny(['sales.invoice', 'invoices.view']);
    return toResponse(inv);
  }

  private async load(id: string) {
    const inv = await this.invoices.findDetail(id);
    if (!inv) throw notFound('الفاتورة غير موجودة', 'Invoice not found');
    return inv;
  }

  /** What to pre-fill for one style-color on a new invoice: this customer's last price for it,
   *  else the active price-list entry for their customer type, else empty (the user must type one). */
  async priceSuggestion(itemId: string, customerId: string): Promise<string | null> {
    const customer = await this.parties.getCustomer(customerId);
    const last = await this.prices.lastPriceForCustomer(itemId, customerId);
    if (last) return last;
    return this.prices.currentFor(itemId, customer.type as CustomerType);
  }

  /** Every style-color on the issue, with its total pieces summed across size SKUs. */
  private async piecesByStyleColor(issueDocumentId: string): Promise<Map<string, number>> {
    const lines = await this.finishedIssues.findLinesWithStyleColor(issueDocumentId);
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
    const issue = await this.finishedIssues.findForInvoicing(dto.issueDocumentId);
    if (!issue) throw notFound('إذن الصرف غير موجود', 'Issue document not found');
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

    let total = new Decimal(0);
    const lineData = dto.lines.map((l) => {
      const pieces = piecesByParent.get(l.itemId)!;
      const lineTotal = new Decimal(l.unitPrice).times(pieces);
      total = total.plus(lineTotal);
      return { itemId: l.itemId, pieces, unitPrice: l.unitPrice, lineTotal: lineTotal.toFixed(2) };
    });

    const customerId = issue.salesOrder.customerId;
    const existingId = issue.invoice?.id;

    return this.tx.run(async () => {
      let invoiceId: string;
      let year: number;
      let number: number;
      if (existingId) {
        const existing = await this.invoices.reopen(existingId);
        year = existing.year;
        number = existing.number;
        invoiceId = existing.id;
      } else {
        const next = await this.numbering.next('INVOICE');
        year = next.year;
        number = next.number;
        const created = await this.invoices.createPosted({
          year,
          number,
          issueDocumentId: dto.issueDocumentId,
          salesOrderId: issue.salesOrderId!,
          customerId,
          createdById: userId,
        });
        invoiceId = created.id;
      }
      await this.invoices.addLines(invoiceId, lineData);
      await this.audit.record({
        action: 'sales.invoice',
        entityType: 'SalesInvoice',
        entityId: invoiceId,
        before: null,
        after: { docNo: formatGlobalDocNo('I', year, number), total: total.toFixed(2) },
      });
      const full = await this.invoices.getDetail(invoiceId);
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
      await this.invoices.cancel(id, dto.reason);
      await this.audit.record({
        action: 'invoices.cancel',
        entityType: 'SalesInvoice',
        entityId: id,
        before: { status: inv.status },
        after: { status: 'CANCELLED', reason: dto.reason },
      });
      const full = await this.invoices.getDetail(id);
      return toResponse(full);
    });
  }

  async pdf(id: string): Promise<Buffer> {
    const inv = await this.load(id);
    await this.access.requireAny(['sales.invoice', 'invoices.view']);
    const settings = await this.settings.getAll();
    const printedBy = await this.users.findArabicName(this.ctx.requireUserId());
    const totalSets = await this.orders.sumOrderedSets(inv.salesOrderId);
    return this.documentPdf.renderInvoice({
      company: {
        legalNameAr: settings['company.legalNameAr'],
        addressAr: inv.issueDocument.factory!.addressAr ?? inv.issueDocument.factory!.nameAr,
      },
      printedBy: printedBy ?? '',
      printedAt: cairoDateTime(new Date()),
      copies: parseCopies(settings['print.copies.INVOICE']),
      doc: {
        number: formatGlobalDocNo('I', inv.year, inv.number),
        date: cairoDate(inv.date),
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
  customer: { nameAr: string; nameEn: string | null };
  salesOrderId: string;
  salesOrder: { year: number; number: number };
  issueDocumentId: string;
  issueDocument: Parameters<typeof docNoOf>[0];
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
    customer: { nameAr: inv.customer.nameAr, nameEn: inv.customer.nameEn },
    issueDocNo: docNoOf(inv.issueDocument),
    orderDocNo: formatGlobalDocNo('O', inv.salesOrder.year, inv.salesOrder.number),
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
