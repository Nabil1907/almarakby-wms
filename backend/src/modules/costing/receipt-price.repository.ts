import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { BaseRepository } from '../../prisma/base.repository';
import { documentsIn, type VisibleScope } from '../rbac/visible-scope';

const include = {
  factory: true,
  warehouse: true,
  supplier: true,
  receiptPrice: { include: { lines: true } },
  landedCost: true,
  lines: {
    orderBy: { lineNo: 'asc' },
    include: {
      rolls: { include: { roll: true } },
      item: {
        include: {
          base: { include: { category: true, stockUnit: true, purchaseUnit: true } },
          customer: { select: { nameAr: true, nameEn: true } },
        },
      },
    },
  },
} satisfies Prisma.DocumentInclude;

/** Company goods that are in stock: a customer's own material has no cost, a reversed receipt no stock. */
const priceable: Prisma.DocumentWhereInput = {
  type: 'RECEIPT',
  status: { in: ['POSTED', 'SHORTAGE_PENDING', 'CLOSED'] },
  customerId: null,
  supplierId: { not: null },
};

export type PriceableReceipt = Prisma.DocumentGetPayload<{ include: typeof include }>;

@Injectable()
export class ReceiptPriceRepository extends BaseRepository {
  async findPage(seen: VisibleScope, priced: boolean, page: number) {
    const where: Prisma.DocumentWhereInput = {
      AND: [
        priceable,
        documentsIn(seen),
        { receiptPrice: priced ? { isNot: null } : { is: null } },
      ],
    };
    const [items, total] = await Promise.all([
      this.db.document.findMany({
        where,
        include,
        orderBy: { createdAt: priced ? 'desc' : 'asc' },
        skip: (page - 1) * 50,
        take: 50,
      }),
      this.db.document.count({ where }),
    ]);
    return { items, total };
  }

  findUnpriced(seen: VisibleScope) {
    return this.db.document.findMany({
      where: { AND: [priceable, documentsIn(seen), { receiptPrice: { is: null } }] },
      include: { factory: true },
    });
  }

  findPriceable(id: string): Promise<PriceableReceipt | null> {
    return this.db.document.findFirst({ where: { ...priceable, id }, include });
  }

  /** Writes the price of each item in the invoice currency; pricing again corrects the earlier figures. */
  async save(
    documentId: string,
    p: {
      currencyCode: string;
      exchangeRate: string;
      lines: { itemId: string; unitPricePurchaseUnit: string }[];
    },
    createdById: string,
  ): Promise<void> {
    const { currencyCode, exchangeRate } = p;
    const { id: receiptPriceId } = await this.db.receiptPrice.upsert({
      where: { documentId },
      create: { documentId, currencyCode, exchangeRate, createdById },
      update: { currencyCode, exchangeRate },
    });
    for (const { itemId, unitPricePurchaseUnit } of p.lines)
      await this.db.receiptPriceLine.upsert({
        where: { receiptPriceId_itemId: { receiptPriceId, itemId } },
        create: { receiptPriceId, itemId, unitPricePurchaseUnit },
        update: { unitPricePurchaseUnit },
      });
  }

  async saveLanded(
    documentId: string,
    cost: Pick<
      Prisma.LandedCostUncheckedCreateInput,
      'totalEgp' | 'shippingEgp' | 'customsEgp' | 'method'
    >,
    createdById: string,
  ): Promise<void> {
    await this.db.landedCost.upsert({
      where: { documentId },
      create: { documentId, ...cost, createdById },
      update: cost,
    });
  }
}
