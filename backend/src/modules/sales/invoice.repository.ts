import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';

const detailInclude = {
  customer: true,
  salesOrder: true,
  issueDocument: { include: { factory: true, warehouse: true } },
  createdBy: { select: { id: true, fullNameAr: true, fullNameEn: true } },
  lines: { include: { item: { include: { base: true, color: true } } } },
} as const;

const deliveryNoteInclude = {
  customer: true,
  salesOrder: true,
  issueDocument: { include: { factory: true } },
  signedBy: { select: { id: true, fullNameAr: true, fullNameEn: true } },
  lines: { include: { item: { include: { base: true, color: true } } } },
} as const;

@Injectable()
export class InvoiceRepository extends BaseRepository {
  async findPage(f: { customerId?: string; salesOrderId?: string; status?: string }, page: number) {
    const where: Prisma.SalesInvoiceWhereInput = {
      ...(f.customerId ? { customerId: f.customerId } : {}),
      ...(f.salesOrderId ? { salesOrderId: f.salesOrderId } : {}),
      ...(f.status ? { status: f.status } : {}),
    };
    const [items, total] = await Promise.all([
      this.db.salesInvoice.findMany({
        where,
        include: detailInclude,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * 50,
        take: 50,
      }),
      this.db.salesInvoice.count({ where }),
    ]);
    return { items, total };
  }

  findDetail(id: string) {
    return this.db.salesInvoice.findUnique({ where: { id }, include: detailInclude });
  }

  getDetail(id: string) {
    return this.db.salesInvoice.findUniqueOrThrow({ where: { id }, include: detailInclude });
  }

  createPosted(data: {
    year: number;
    number: number;
    issueDocumentId: string;
    salesOrderId: string;
    customerId: string;
    createdById: string;
  }) {
    return this.db.salesInvoice.create({ data: { ...data, status: 'POSTED' } });
  }

  /** Brings a cancelled invoice back under its old number, dated today and without lines. */
  async reopen(id: string) {
    await this.db.salesInvoiceLine.deleteMany({ where: { salesInvoiceId: id } });
    return this.db.salesInvoice.update({
      where: { id },
      data: { status: 'POSTED', cancelReason: null, date: new Date() },
    });
  }

  /** Numbered from 1 in the order given. */
  async addLines(
    salesInvoiceId: string,
    lines: { itemId: string; pieces: number; unitPrice: string; lineTotal: string }[],
  ): Promise<void> {
    await this.db.salesInvoiceLine.createMany({
      data: lines.map((l, i) => ({ ...l, salesInvoiceId, lineNo: i + 1 })),
    });
  }

  async cancel(id: string, cancelReason: string): Promise<void> {
    await this.db.salesInvoice.update({
      where: { id },
      data: { status: 'CANCELLED', cancelReason },
    });
  }

  /** The newest line this customer was invoiced for this style-color; cancelled invoices do not count. */
  findLastLineOfCustomer(itemId: string, customerId: string) {
    return this.db.salesInvoiceLine.findFirst({
      where: { itemId, salesInvoice: { customerId, status: { not: 'CANCELLED' } } },
      orderBy: { salesInvoice: { date: 'desc' } },
    });
  }

  // ── delivery note ──

  findForDeliveryNote(id: string) {
    return this.db.salesInvoice.findUnique({ where: { id }, include: deliveryNoteInclude });
  }

  markDeliveryNoteSigned(id: string, byUserId: string) {
    return this.db.salesInvoice.update({
      where: { id },
      data: { deliveryNoteSignedAt: new Date(), deliveryNoteSignedById: byUserId },
    });
  }

  async setDeliveryNotePhoto(id: string, attachmentId: string): Promise<void> {
    await this.db.salesInvoice.update({
      where: { id },
      data: { deliveryNotePhotoAttachmentId: attachmentId },
    });
  }
}
