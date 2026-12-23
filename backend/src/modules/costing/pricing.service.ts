import { Injectable } from '@nestjs/common';
import { badRequest, notFound } from '../../common/errors';
import { RequestContext } from '../../common/request-context';
import { toPurchaseUnits } from '../../common/units';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { AccessService } from '../rbac/access.service';
import { CurrencyRepository } from '../settings/currency.repository';
import { D, docNoOf, itemRef, money, qty3, sum } from '../stock/stock-view';
import { StockEngine } from '../stock/stock.engine';
import type { LandedCostDto, PriceReceiptDto, PricingListQuery } from './pricing.dto';
import { receiptCosts, type SpreadMethod } from './receipt-cost';
import { ReceiptPriceRepository, type PriceableReceipt } from './receipt-price.repository';

const BASE_CURRENCY = 'EGP';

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
    private readonly currencies: CurrencyRepository,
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

  async rates(id: string) {
    const doc = await this.load(id);
    return this.currencies.findRatesAt(doc.confirmedAt ?? doc.postedAt ?? doc.createdAt);
  }

  /** One row per item: a receipt may list the same item on several lines, but it has one price. */
  private quantities(doc: PriceableReceipt) {
    const byItem = new Map<string, PriceableReceipt['lines']>();
    for (const l of doc.lines) byItem.set(l.itemId, [...(byItem.get(l.itemId) ?? []), l]);
    return [...byItem.values()].map((same) => ({
      item: same[0].item,
      qty: sum(
        same.map((l) =>
          l.rolls.length > 0
            ? sum(l.rolls.map((r) => D(r.roll?.originalLength ?? r.actualLength)))
            : D(l.qtyActual),
        ),
      ),
    }));
  }

  /** The cost of each item from what is saved on the receipt; empty while a price is missing. */
  private costsOf(doc: PriceableReceipt) {
    const price = doc.receiptPrice;
    const lines = this.quantities(doc).flatMap(({ item, qty }) => {
      const p = price?.lines.find((l) => l.itemId === item.id);
      const factor = D(item.base.purchaseFactor);
      return p ? [{ itemId: item.id, price: D(p.unitPricePurchaseUnit), factor, qty }] : [];
    });
    const { landedCost } = doc;
    return receiptCosts(
      lines,
      D(price?.exchangeRate),
      landedCost && {
        total: D(landedCost.totalEgp),
        method: landedCost.method === 'BY_QTY' ? 'BY_QTY' : 'BY_VALUE',
      },
    );
  }

  private view(doc: PriceableReceipt) {
    const costs = this.costsOf(doc);
    const lines = this.quantities(doc).map(({ item, qty }) => {
      const price = doc.receiptPrice?.lines.find((p) => p.itemId === item.id);
      const cost = costs.find((c) => c.itemId === item.id);
      const { purchaseUnit: pu, stockUnit: su } = item.base;
      return {
        item: itemRef(item),
        qty: qty3(qty),
        qtyPurchaseUnit: qty3(toPurchaseUnits(item.base, qty)),
        stockUnit: { nameAr: su.nameAr, nameEn: su.nameEn },
        purchaseUnit: { nameAr: pu.nameAr, nameEn: pu.nameEn },
        purchaseFactor: item.base.purchaseFactor.toString(),
        unitPricePurchaseUnit: price ? money(D(price.unitPricePurchaseUnit)) : null,
        landedPerUnitEgp: cost ? money(cost.landedPerUnit) : null,
        unitCostEgp: cost ? money(cost.unitCost) : null,
      };
    });
    const names = (o: { nameAr: string; nameEn: string | null }) => ({
      nameAr: o.nameAr,
      nameEn: o.nameEn,
    });
    const { landedCost, receiptPrice } = doc;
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
      pricedAt: receiptPrice?.updatedAt ?? null,
      // What the supplier is usually paid in, until the receipt has a price of its own.
      currencyCode: receiptPrice?.currencyCode ?? doc.supplier?.currencyCode ?? BASE_CURRENCY,
      exchangeRate: receiptPrice ? D(receiptPrice.exchangeRate).toString() : null,
      landed: landedCost && {
        shippingEgp: money(D(landedCost.shippingEgp)),
        customsEgp: money(D(landedCost.customsEgp)),
        method: landedCost.method,
      },
      lines,
    };
  }

  /** The currency and its rate, checked: EGP is always 1. */
  private async currencyOf(dto: PriceReceiptDto) {
    const code = dto.currencyCode ?? BASE_CURRENCY;
    if (code === BASE_CURRENCY) return { currencyCode: code, exchangeRate: '1' };
    if (!(await this.currencies.findByCode(code))?.isActive)
      throw badRequest(
        'UNKNOWN_CURRENCY',
        'العملة دي مش موجودة أو موقوفة',
        { code },
        'No such active currency',
      );
    if (!dto.exchangeRate || D(dto.exchangeRate).lte(0))
      throw badRequest(
        'RATE_REQUIRED',
        'اكتب سعر الصرف يوم الاستلام',
        undefined,
        'Enter the exchange rate of the day of the receipt',
      );
    return { currencyCode: code, exchangeRate: dto.exchangeRate };
  }

  /** Quantities add up only in one unit: metres and buttons cannot share a cost by quantity. */
  private checkMethod(doc: PriceableReceipt, method: SpreadMethod) {
    if (method === 'BY_QTY' && new Set(doc.lines.map((l) => l.item.base.stockUnitId)).size > 1)
      throw badRequest(
        'MIXED_UNITS',
        'الأصناف بوحدات مختلفة، فالتوزيع لازم يكون بالقيمة',
        undefined,
        'The items have different units, so the cost can only be spread by value',
      );
  }

  private landedRow(l: LandedCostDto) {
    return {
      shippingEgp: l.shippingEgp,
      customsEgp: l.customsEgp,
      totalEgp: money(D(l.shippingEgp).plus(l.customsEgp)),
      method: l.method,
    };
  }

  async price(id: string, dto: PriceReceiptDto) {
    const userId = this.ctx.requireUserId();
    const doc = await this.load(id);
    if (dto.landed) {
      await this.access.require('receipts.landed_cost', {
        factoryId: doc.factoryId,
        warehouseId: doc.warehouseId ?? undefined,
      });
      this.checkMethod(doc, dto.landed.method);
    }
    const items = new Set(doc.lines.map((l) => l.itemId));
    const given = new Set(dto.lines.map((l) => l.itemId));
    if (
      given.size !== dto.lines.length ||
      given.size !== items.size ||
      [...given].some((itemId) => !items.has(itemId))
    )
      throw badRequest(
        'PRICE_EVERY_ITEM',
        'لازم سعر واحد لكل صنف في الاستلام',
        undefined,
        'Every item of the receipt needs exactly one price',
      );
    const currency = await this.currencyOf(dto);
    const recorded = (d: PriceableReceipt) => {
      const { lines, currencyCode, exchangeRate, landed } = this.view(d);
      return {
        currencyCode,
        exchangeRate,
        landed,
        prices: d.receiptPrice
          ? lines.map((l) => ({
              itemId: l.item.id,
              unitPricePurchaseUnit: l.unitPricePurchaseUnit,
              unitCostEgp: l.unitCostEgp,
            }))
          : null,
      };
    };
    return this.tx.run(async () => {
      await this.prices.save(id, { ...currency, lines: dto.lines }, userId);
      if (dto.landed) await this.prices.saveLanded(id, this.landedRow(dto.landed), userId);
      const after = await this.load(id);
      // On what is saved, so shipping entered earlier stays inside the cost when only a price is corrected.
      const costs = this.costsOf(after);
      if (costs.some((c) => c.unitCost.minus(c.landedPerUnit).lte(0)))
        throw badRequest(
          'PRICE_TOO_SMALL',
          'السعر لازم يطلّع تكلفة قرش على الأقل للوحدة',
          undefined,
          'The price must come to at least 0.01 EGP per unit',
        );
      await this.stock.setCost({
        receiptDocumentId: id,
        userId,
        costs: costs.map(({ itemId, unitCost }) => ({ itemId, unitCostEgp: unitCost })),
      });
      await this.audit.record({
        action: 'receipts.price',
        entityType: 'Document',
        entityId: id,
        factoryId: doc.factoryId,
        before: recorded(doc),
        after: recorded(after),
      });
      return this.view(after);
    });
  }
}
