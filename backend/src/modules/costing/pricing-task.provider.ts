import { Injectable } from '@nestjs/common';
import { PermissionService } from '../rbac/permission.service';
import { narrowScope } from '../rbac/visible-scope';
import { docNoOf } from '../stock/stock-view';
import type { TaskItem, TaskProvider } from '../tasks/task.types';
import { ReceiptPriceRepository } from './receipt-price.repository';

/**
 * استلام مستني تسعير: goods in stock with no cost yet, for whoever prices them. The owner may price too, but
 * their tasks are decisions, so whoever decides on shortages gets none.
 */
@Injectable()
export class PricingTaskProvider implements TaskProvider {
  constructor(
    private readonly prices: ReceiptPriceRepository,
    private readonly perms: PermissionService,
  ) {}

  async tasksFor(userId: string): Promise<TaskItem[]> {
    const { permissions } = await this.perms.snapshot(userId);
    if (permissions['receipts.decide_shortage']?.scopes.length) return [];
    const seen = narrowScope(permissions['receipts.price']?.scopes ?? []);
    if (!seen) return [];
    return (await this.prices.findUnpriced(seen)).map((d) => ({
      type: 'receipt.price',
      documentId: d.id,
      docNo: docNoOf(d) ?? '—',
      titleAr: 'استلام مستني تسعير',
      titleEn: 'Receipt awaiting its price',
      factoryId: d.factoryId,
      since: d.postedAt ?? d.createdAt,
    }));
  }
}
