import { Injectable } from '@nestjs/common';
import type { Document, Prisma, ShortageDecisionType } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';

const detailInclude = {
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

const inFactories = (f: Set<string> | 'ALL'): Prisma.DocumentWhereInput =>
  f === 'ALL' ? {} : { factoryId: { in: [...f] } };

export interface ReceiptFilter {
  warehouseIds: string[];
  factoryId?: string;
  status?: string;
  supplierId?: string;
  customerId?: string;
  search?: string;
}

export interface ReceiptHeader {
  factoryId: string;
  warehouseId: string;
  supplierId: string | null;
  customerId: string | null;
  supplierInvoiceNo: string | null;
  containerNo: string | null;
  paperSerialNo: string | null;
  supplierDeliveryNo: string | null;
  customerFabricOrderId: string | null;
  notes: string | null;
}

@Injectable()
export class ReceiptRepository extends BaseRepository {
  async findPage(f: ReceiptFilter, userId: string, page: number) {
    const where: Prisma.DocumentWhereInput = {
      type: 'RECEIPT',
      warehouseId: { in: f.warehouseIds },
      ...(f.factoryId ? { factoryId: f.factoryId } : {}),
      ...(f.status ? { status: f.status } : {}),
      ...(f.supplierId ? { supplierId: f.supplierId } : {}),
      ...(f.customerId ? { customerId: f.customerId } : {}),
      AND: [
        // Somebody else's draft is not shown.
        { OR: [{ status: { not: 'DRAFT' } }, { createdById: userId }] },
        f.search
          ? {
              OR: [
                { supplierInvoiceNo: { contains: f.search, mode: 'insensitive' } },
                { containerNo: { contains: f.search, mode: 'insensitive' } },
              ],
            }
          : {},
      ],
    };
    const [rows, total] = await Promise.all([
      this.db.document.findMany({
        where,
        include: detailInclude,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * 50,
        take: 50,
      }),
      this.db.document.count({ where }),
    ]);
    return { rows, total };
  }

  findDetail(id: string) {
    return this.db.document.findFirst({ where: { id, type: 'RECEIPT' }, include: detailInclude });
  }

  createDraft(
    header: ReceiptHeader,
    d: { year: number; number: number; createdById: string },
  ): Promise<Document> {
    return this.db.document.create({
      data: { ...header, ...d, type: 'RECEIPT', status: 'DRAFT' },
    });
  }

  updateHeader(id: string, header: ReceiptHeader): Promise<Document> {
    return this.db.document.update({ where: { id }, data: header });
  }

  async deleteLines(documentId: string): Promise<void> {
    await this.db.documentLineRoll.deleteMany({ where: { line: { documentId } } });
    await this.db.documentLine.deleteMany({ where: { documentId } });
  }

  findLinesForValidation(documentId: string) {
    return this.db.documentLine.findMany({
      where: { documentId },
      include: {
        rolls: true,
        item: {
          include: { base: { include: { category: true, stockUnit: true, purchaseUnit: true } } },
        },
      },
    });
  }

  /** In item order, so two receipts never lock stock in opposite orders. */
  findLinesForPosting(documentId: string) {
    return this.db.documentLine.findMany({
      where: { documentId },
      orderBy: { itemId: 'asc' },
      include: { rolls: { orderBy: { id: 'asc' } }, item: { include: { base: true } } },
    });
  }

  findLinesWithItem(documentId: string) {
    return this.db.documentLine.findMany({
      where: { documentId },
      include: { rolls: true, item: true },
    });
  }

  /** Another receipt of the same supplier or customer with this invoice number, reversed ones aside. */
  async findSameInvoice(doc: Document) {
    if (!doc.supplierInvoiceNo?.trim()) return null;
    return this.db.document.findFirst({
      where: {
        id: { not: doc.id },
        type: 'RECEIPT',
        status: { not: 'REVERSED' },
        supplierInvoiceNo: { equals: doc.supplierInvoiceNo, mode: 'insensitive' },
        ...(doc.supplierId ? { supplierId: doc.supplierId } : { customerId: doc.customerId }),
      },
    });
  }

  markSubmitted(id: string, number: number, year: number): Promise<Document> {
    return this.db.document.update({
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
  }

  markConfirmed(
    id: string,
    status: 'POSTED' | 'SHORTAGE_PENDING',
    byUserId: string,
  ): Promise<Document> {
    return this.db.document.update({
      where: { id },
      data: {
        status,
        confirmedAt: new Date(),
        confirmedById: byUserId,
        postedAt: new Date(),
        postedById: byUserId,
      },
    });
  }

  markReturned(id: string, reason: string, byUserId: string): Promise<Document> {
    return this.db.document.update({
      where: { id },
      data: {
        status: 'RETURNED',
        returnedReason: reason,
        returnedAt: new Date(),
        returnedById: byUserId,
      },
    });
  }

  async createShortageDecision(d: {
    documentId: string;
    decision: ShortageDecisionType;
    shortages: object[];
    claimNote: string | null;
    decidedById: string;
    viaDelegation: boolean;
  }): Promise<void> {
    const { shortages, ...data } = d;
    await this.db.shortageDecision.create({
      data: {
        ...data,
        shortageSnapshot: shortages as Prisma.InputJsonArray,
        decidedAt: new Date(),
      },
    });
  }

  // ── tasks ── (`ALL` or the factories the user may act in)

  findAwaitingConfirm(factories: Set<string> | 'ALL', notCreatedBy: string) {
    return this.findInStatus('PENDING_CONFIRM', {
      createdById: { not: notCreatedBy },
      ...inFactories(factories),
    });
  }

  findAwaitingShortageDecision(factories: Set<string> | 'ALL') {
    return this.findInStatus('SHORTAGE_PENDING', inFactories(factories));
  }

  findReturnedTo(userId: string) {
    return this.findInStatus('RETURNED', { createdById: userId });
  }

  private findInStatus(status: string, where: Prisma.DocumentWhereInput) {
    return this.db.document.findMany({
      where: { ...where, type: 'RECEIPT', status },
      include: { factory: true },
    });
  }
}
