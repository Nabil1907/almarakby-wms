import { Injectable } from '@nestjs/common';
import type { CustomerType } from '@prisma/client';
import Decimal from 'decimal.js';
import { D, docNoOf, qty3 } from '../stock/stock-view';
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
import {
  InvoiceDraftDto,
  InvoiceDraftLineDto,
  InvoiceLineResponseDto,
  InvoiceResponseDto,
  make,
} from './invoice-response.dto';
import type { CancelInvoiceDto, CreateInvoiceDto } from './invoices.dto';
import { PricesService } from './prices.service';
import { InvoiceRepository, type InvoiceDetail } from './invoice.repository';
import { printLine } from './invoice-print';
import { SalesOrderRepository } from './sales-order.repository';
import { PartyRepository } from '../parties/party.repository';
import { UserRepository } from '../users/user.repository';

/** الفاتورة: exactly one per issue of finished goods or sold fabric. Quantities are never typed by
 *  hand — they come straight from the issue; only the price is set here. Cancelling reopens the issue to "waiting for an invoice" rather than deleting history. */
@Injectable()
export class InvoicesService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly invoices: InvoiceRepository,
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

  /** Issues that wait for an invoice, finished goods and sold fabric together, oldest first. */
  async waiting() {
    await this.access.require('sales.invoice');
    const seen = await this.access.visible(['sales.invoice']);
    const docs = await this.invoices.findIssuesAwaitingInvoice(seen);
    return docs.map((d) => ({
      id: d.id,
      docNo: docNoOf(d),
      type: d.type,
      factoryId: d.factoryId,
      factory: d.factory && { nameAr: d.factory.nameAr, nameEn: d.factory.nameEn },
      customer: nameOf(d.salesOrder?.customer ?? d.customer),
      createdAt: d.createdAt,
    }));
  }

  /** What an invoice for this issue bills, with a price to start from for each line. */
  async draft(issueDocumentId: string) {
    await this.access.require('sales.invoice');
    const b = await this.billable(issueDocumentId);
    return make(InvoiceDraftDto, {
      issueDocumentId,
      issueDocNo: docNoOf(b.issue),
      factoryId: b.issue.factoryId,
      customerId: b.customerId,
      customer: nameOf(b.issue.salesOrder?.customer ?? b.issue.customer),
      lines: await Promise.all(
        b.lines.map(async (l) =>
          make(InvoiceDraftLineDto, {
            itemId: l.item.id,
            factoryId: b.issue.factoryId,
            ...namesOf(l.item),
            code: l.item.code,
            quantity: l.quantity.toString(),
            unit: l.pieces === null ? unitOf(l.item) : null,
            suggestedPrice: await this.priceSuggestion(l.item.id, b.customerId),
          }),
        ),
      ),
    });
  }

  /**
   * The issue and what it bills: pieces per style-color for finished goods, or the quantity in its own unit per
   * item for fabric that was sold. A customer's own fabric is never sold to them, so it is never billed.
   */
  private async billable(issueDocumentId: string) {
    const issue = await this.invoices.findIssueForInvoicing(issueDocumentId);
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
    const fabric = issue.type === 'FABRIC_ISSUE';
    if (
      fabric &&
      (issue.warehouse?.kind === 'CUSTOMER_MATERIAL' ||
        issue.lines.some((l) => l.rolls.some((r) => r.roll?.ownerCustomerId)))
    )
      throw badRequest(
        'CUSTOMER_FABRIC',
        'ده قماش العميل نفسه، مايتعملوش فاتورة بيع',
        undefined,
        "This is the customer's own fabric: it cannot be invoiced as a sale",
      );
    const customerId = fabric ? issue.customerId : issue.salesOrder?.customerId;
    if (!customerId)
      throw badRequest(
        'NO_ORDER',
        'إذن الصرف مش مربوط بأوردر',
        undefined,
        'The issue is not linked to an order',
      );
    const byItem = new Map<string, { item: BilledItem; quantity: Decimal }>();
    for (const l of issue.lines) {
      const item: BilledItem | null = fabric ? l.item : l.item.parentItem;
      if (!item) continue;
      const qty =
        l.rolls.length > 0
          ? l.rolls.reduce((s, r) => s.plus(D(r.actualLength)), new Decimal(0))
          : D(l.qtyActual);
      const sum = byItem.get(item.id) ?? { item, quantity: new Decimal(0) };
      sum.quantity = sum.quantity.plus(qty);
      byItem.set(item.id, sum);
    }
    if (byItem.size === 0)
      throw badRequest('NO_LINES', 'إذن الصرف فاضي', undefined, 'The issue has no lines');
    const lines = [...byItem.values()].map((l) => ({
      ...l,
      pieces: fabric ? null : l.quantity.toNumber(),
    }));
    return { issue, customerId, lines };
  }

  async create(dto: CreateInvoiceDto) {
    const userId = this.ctx.requireUserId();
    await this.access.require('sales.invoice');
    const { issue, customerId, lines } = await this.billable(dto.issueDocumentId);
    const billed = new Map(lines.map((l) => [l.item.id, l]));
    const dtoItemIds = new Set(dto.lines.map((l) => l.itemId));
    if (
      dto.lines.length !== billed.size ||
      dtoItemIds.size !== billed.size ||
      [...billed.keys()].some((id) => !dtoItemIds.has(id))
    )
      throw badRequest(
        'LINES_MISMATCH',
        'سطور الفاتورة لازم تطابق إذن الصرف بالظبط',
        undefined,
        'Invoice lines must exactly match the issue',
      );

    let total = new Decimal(0);
    const lineData = dto.lines.map((l) => {
      const { pieces, quantity } = billed.get(l.itemId)!;
      // Rounded per line, so the lines on the paper always add up to its total.
      const lineTotal = new Decimal(l.unitPrice).times(quantity).toDecimalPlaces(2);
      total = total.plus(lineTotal);
      return {
        itemId: l.itemId,
        pieces,
        qty: pieces === null ? qty3(quantity) : null,
        unitPrice: l.unitPrice,
        lineTotal: lineTotal.toFixed(2),
      };
    });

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
          salesOrderId: issue.salesOrderId,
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
    const totalSets = inv.salesOrderId ? await this.orders.sumOrderedSets(inv.salesOrderId) : 0;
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
        issueNo: docNoOf(inv.issueDocument) ?? '—',
        orderNo: inv.salesOrder
          ? formatGlobalDocNo('O', inv.salesOrder.year, inv.salesOrder.number)
          : null,
        sets: totalSets > 0 ? String(totalSets) : undefined,
      },
      lines: inv.lines.map(printLine),
    });
  }
}

type BilledItem = {
  id: string;
  code: string;
  variantNameAr: string;
  variantNameEn: string;
  base: {
    nameAr: string;
    nameEn: string;
    stockUnit: { code: string; nameAr: string; nameEn: string };
  };
};
const nameOf = (c: { nameAr: string; nameEn: string | null } | null | undefined) =>
  c ? { nameAr: c.nameAr, nameEn: c.nameEn } : null;
const namesOf = (i: BilledItem) => ({
  nameAr: `${i.base.nameAr} ${i.variantNameAr}`,
  nameEn: `${i.base.nameEn} ${i.variantNameEn}`,
});
const unitOf = ({ base: { stockUnit: u } }: BilledItem) => ({
  code: u.code,
  nameAr: u.nameAr,
  nameEn: u.nameEn,
});

function toResponse(inv: InvoiceDetail) {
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
    orderDocNo: inv.salesOrder
      ? formatGlobalDocNo('O', inv.salesOrder.year, inv.salesOrder.number)
      : null,
    salesOrderId: inv.salesOrderId,
    issueDocumentId: inv.issueDocumentId,
    cancelReason: inv.cancelReason,
    totalEgp: total.toFixed(2),
    lines: inv.lines.map((l) =>
      make(InvoiceLineResponseDto, {
        id: l.id,
        itemId: l.itemId,
        ...namesOf(l.item),
        pieces: l.pieces,
        qty: l.qty ? qty3(l.qty) : null,
        unit: l.qty ? unitOf(l.item) : null,
        unitPrice: l.unitPrice!.toString(),
        lineTotal: l.lineTotal!.toString(),
      }),
    ),
  });
}
