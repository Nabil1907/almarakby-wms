import { Injectable } from '@nestjs/common';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { AccessService } from '../rbac/access.service';
import type { CustomerType } from '@prisma/client';
import type { PriceListQuery, SetPriceDto } from './prices.dto';
import { PriceListRepository } from './price-list.repository';
import { InvoiceRepository } from './invoice.repository';

/** قائمة الأسعار: append-only — a new price never overwrites the old row, it just becomes the
 *  one with the latest `effectiveFrom` that isn't in the future. */
@Injectable()
export class PricesService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly priceList: PriceListRepository,
    private readonly invoices: InvoiceRepository,
    private readonly ctx: RequestContext,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  async list(q: PriceListQuery) {
    await this.access.requireAny(['prices.set', 'price_list.view']);
    const page = Number(q.page ?? 1);
    const { items, total } = await this.priceList.findPage(
      { itemId: q.itemId, customerType: q.customerType as CustomerType | undefined },
      page,
    );
    return { items, total, page, pageSize: 50 };
  }

  async set(dto: SetPriceDto) {
    const userId = this.ctx.requireUserId();
    await this.access.require('prices.set');
    return this.tx.run(async () => {
      const entry = await this.priceList.create({
        itemId: dto.itemId,
        customerType: dto.customerType,
        unitPrice: dto.unitPrice,
        effectiveFrom: dto.effectiveFrom ? new Date(dto.effectiveFrom) : new Date(),
        createdById: userId,
      });
      await this.audit.record({
        action: 'prices.set',
        entityType: 'PriceListEntry',
        entityId: entry.id,
        before: null,
        after: { itemId: dto.itemId, customerType: dto.customerType, unitPrice: dto.unitPrice },
      });
      return entry;
    });
  }

  /** The active price for a style-color and customer type right now (latest `effectiveFrom` that
   *  isn't in the future), or null if none has ever been set. */
  async currentFor(itemId: string, customerType: CustomerType): Promise<string | null> {
    const entry = await this.priceList.findCurrent(itemId, customerType);
    return entry ? entry.unitPrice.toFixed(2) : null;
  }

  /** The price this specific customer last paid for this style-color, if any (invoices only — a
   *  cancelled invoice's price doesn't count). */
  async lastPriceForCustomer(itemId: string, customerId: string): Promise<string | null> {
    const line = await this.invoices.findLastLineOfCustomer(itemId, customerId);
    return line ? line.unitPrice.toFixed(2) : null;
  }
}
