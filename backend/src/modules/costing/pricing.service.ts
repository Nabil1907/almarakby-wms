import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { badRequest, notFound } from '../../common/errors';
import { RequestContext } from '../../common/request-context';
import { toPurchaseUnits } from '../../common/units';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { AccessService } from '../rbac/access.service';
import { D, docNoOf, itemRef, money, qty3, sum } from '../stock/stock-view';
import { StockEngine } from '../stock/stock.engine';
import type { PriceReceiptDto, PricingListQuery } from './pricing.dto';
import { ReceiptPriceRepository, type PriceableReceipt } from './receipt-price.repository';

/** تسعير الاستلامات: gives the goods of a receipt their cost, which is what the stock value is made of. */
@Injectable()
export class PricingService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly prices: ReceiptPriceRepository,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly ctx: RequestContext,
    private readonly stock: StockEngine,
  ) {}

  async list(q: PricingListQuery) {
    const seen = await this.access.visible(['receipts.price']);
    const page = Number(q.page ?? 1);
    const { items, total } = await this.prices.findPage(seen, q.state === 'priced', page);
    return { items: items.map((d) => this.view(d)), total, page, pageSize: 50 };
  }

  async get(id: string) {
    return this.view(await this.load(id));
  }

  private async load(id: string): Promise<PriceableReceipt> {
    const doc = await this.prices.findPriceable(id);
    if (!doc) throw notFound('مفيش استلام يتسعّر بالرقم ده', 'No receipt to price here');
    await this.access.require('receipts.price', {
      factoryId: doc.factoryId,
      warehouseId: doc.warehouseId ?? undefined,
    });
    return doc;
  }

  /** One row per item: a receipt may list the same item on several lines, but it has one price. */
  private view(doc: PriceableReceipt) {
    const byItem = new Map<string, PriceableReceipt['lines']>();
    for (const l of doc.lines) byItem.set(l.itemId, [...(byItem.get(l.itemId) ?? []), l]);
    const lines = [...byItem.values()].map((same) => {
      const { item } = same[0];
      const qty = sum(
        same.map((l) =>
          l.rolls.length > 0
            ? sum(l.rolls.map((r) => D(r.roll?.originalLength ?? r.actualLength)))
            : D(l.qtyActual),
        ),
      );
      const price = doc.receiptPrice?.lines.find((p) => p.itemId === item.id);
      const { purchaseUnit: pu, stockUnit: su } = item.base;
      return {
        item: itemRef(item),
        qty: qty3(qty),
        qtyPurchaseUnit: qty3(toPurchaseUnits(item.base, qty)),
        stockUnit: { nameAr: su.nameAr, nameEn: su.nameEn },
        purchaseUnit: { nameAr: pu.nameAr, nameEn: pu.nameEn },
        purchaseFactor: item.base.purchaseFactor.toString(),
        unitPricePurchaseUnit: price ? money(D(price.unitPricePurchaseUnit)) : null,
        unitCostEgp: price ? money(this.costOf(item.base, D(price.unitPricePurchaseUnit))) : null,
      };
    });
    const names = (o: { nameAr: string; nameEn: string | null }) => ({
      nameAr: o.nameAr,
      nameEn: o.nameEn,
    });
    return {
      id: doc.id,
      docNo: docNoOf(doc),
      factoryId: doc.factoryId,
      factory: names(doc.factory),
      warehouseId: doc.warehouseId,
      warehouse: doc.warehouse && names(doc.warehouse),
      supplier: doc.supplier && names(doc.supplier),
      supplierInvoiceNo: doc.supplierInvoiceNo,
      createdAt: doc.createdAt,
      pricedAt: doc.receiptPrice?.updatedAt ?? null,
      lines,
    };
  }

  private costOf(base: { purchaseFactor: { toString(): string } }, price: Decimal): Decimal {
    return price.div(base.purchaseFactor.toString()).toDecimalPlaces(2);
  }

  async price(id: string, dto: PriceReceiptDto) {
    const userId = this.ctx.requireUserId();
    const doc = await this.load(id);
    const bases = new Map(doc.lines.map((l) => [l.itemId, l.item.base]));
    const given = new Set(dto.lines.map((l) => l.itemId));
    if (
      given.size !== dto.lines.length ||
      given.size !== bases.size ||
      [...given].some((itemId) => !bases.has(itemId))
    )
      throw badRequest(
        'PRICE_EVERY_ITEM',
        'لازم سعر واحد لكل صنف في الاستلام',
        undefined,
        'Every item of the receipt needs exactly one price',
      );
    const costs = dto.lines.map((l) => ({
      itemId: l.itemId,
      unitCostEgp: this.costOf(bases.get(l.itemId)!, D(l.unitPricePurchaseUnit)),
    }));
    if (costs.some((c) => c.unitCostEgp.lte(0)))
      throw badRequest(
        'PRICE_TOO_SMALL',
        'السعر لازم يطلّع تكلفة قرش على الأقل للوحدة',
        undefined,
        'The price must come to at least 0.01 EGP per unit',
      );
    const pricesOf = (d: PriceableReceipt) =>
      d.receiptPrice?.lines.map((l) => ({
        itemId: l.itemId,
        unitPricePurchaseUnit: money(D(l.unitPricePurchaseUnit)),
      })) ?? null;
    return this.tx.run(async () => {
      await this.prices.save(id, dto.lines, userId);
      await this.stock.setCost({ receiptDocumentId: id, userId, costs });
      const after = await this.load(id);
      await this.audit.record({
        action: 'receipts.price',
        entityType: 'Document',
        entityId: id,
        factoryId: doc.factoryId,
        before: { prices: pricesOf(doc) },
        after: { prices: pricesOf(after) },
      });
      return this.view(after);
    });
  }
}
