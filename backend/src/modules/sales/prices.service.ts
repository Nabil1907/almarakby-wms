import { Injectable } from '@nestjs/common';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { AccessService } from '../rbac/access.service';
import type { CustomerType } from '@prisma/client';
import type { PriceListQuery, SetPriceDto } from './prices.dto';

/** قائمة الأسعار: append-only — a new price never overwrites the old row, it just becomes the
 *  one with the latest `effectiveFrom` that isn't in the future. */
@Injectable()
export class PricesService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly ctx: RequestContext,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  async list(q: PriceListQuery) {
    await this.access.require('prices.set');
    const page = Number(q.page ?? 1);
    const where = {
      ...(q.itemId ? { itemId: q.itemId } : {}),
      ...(q.customerType ? { customerType: q.customerType as CustomerType } : {}),
    };
    const [items, total] = await Promise.all([
      this.tx.client.priceListEntry.findMany({
        where,
        include: { item: { include: { base: true } } },
        orderBy: [{ itemId: 'asc' }, { effectiveFrom: 'desc' }],
        skip: (page - 1) * 50,
        take: 50,
      }),
      this.tx.client.priceListEntry.count({ where }),
    ]);
    return { items, total, page, pageSize: 50 };
  }

  async set(dto: SetPriceDto) {
    const userId = this.ctx.requireUserId();
    await this.access.require('prices.set');
    return this.tx.run(async () => {
      const entry = await this.tx.client.priceListEntry.create({
        data: {
          itemId: dto.itemId,
          customerType: dto.customerType,
          unitPrice: dto.unitPrice,
          effectiveFrom: dto.effectiveFrom ? new Date(dto.effectiveFrom) : new Date(),
          createdById: userId,
        },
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
    const entry = await this.tx.client.priceListEntry.findFirst({
      where: { itemId, customerType, effectiveFrom: { lte: new Date() } },
      orderBy: { effectiveFrom: 'desc' },
    });
    return entry ? entry.unitPrice.toFixed(2) : null;
  }

  /** The price this specific customer last paid for this style-color, if any (invoices only — a
   *  cancelled invoice's price doesn't count). */
  async lastPriceForCustomer(itemId: string, customerId: string): Promise<string | null> {
    const line = await this.tx.client.salesInvoiceLine.findFirst({
      where: { itemId, salesInvoice: { customerId, status: { not: 'CANCELLED' } } },
      orderBy: { salesInvoice: { date: 'desc' } },
    });
    return line ? line.unitPrice.toFixed(2) : null;
  }
}
