import { Injectable } from '@nestjs/common';
import { PermissionService } from '../rbac/permission.service';
import { docNoOf } from '../stock/stock-view';
import type { TaskItem, TaskProvider } from '../tasks/task.types';
import { ReceiptRepository } from './receipt.repository';

/** Receipts waiting for a user: confirm, returned to me, shortage to decide. */
@Injectable()
export class ReceiptsTaskProvider implements TaskProvider {
  constructor(
    private readonly receipts: ReceiptRepository,
    private readonly perms: PermissionService,
  ) {}

  async tasksFor(userId: string): Promise<TaskItem[]> {
    const snap = await this.perms.snapshot(userId);
    const factoriesFor = (key: string): Set<string> | 'ALL' => {
      const scopes = snap.permissions[key]?.scopes ?? [];
      if (scopes.some((s) => s.type === 'ALL')) return 'ALL';
      return new Set(scopes.filter((s) => s.type === 'FACTORY').map((s) => s.factoryId!));
    };
    const confirmFactories = factoriesFor('receipts.confirm');
    const shortageFactories = factoriesFor('receipts.decide_shortage');

    const [toConfirm, returned, shortages] = await Promise.all([
      confirmFactories === 'ALL' || confirmFactories.size > 0
        ? this.receipts.findAwaitingConfirm(confirmFactories, userId)
        : [],
      this.receipts.findReturnedTo(userId),
      shortageFactories === 'ALL' || shortageFactories.size > 0
        ? this.receipts.findAwaitingShortageDecision(shortageFactories)
        : [],
    ]);

    const map = (
      docs: typeof toConfirm,
      type: string,
      titleAr: string,
      titleEn: string,
      since: (d: (typeof docs)[number]) => Date,
    ): TaskItem[] =>
      docs.map((d) => ({
        type,
        documentId: d.id,
        docNo: docNoOf(d) ?? '—',
        titleAr,
        titleEn,
        factoryId: d.factoryId,
        since: since(d),
      }));

    return [
      ...map(
        toConfirm,
        'receipt.confirm',
        'إذن استلام في انتظار التأكيد',
        'Receipt awaiting confirmation',
        (d) => d.createdAt,
      ),
      ...map(
        returned,
        'receipt.returned',
        'إذن استلام مُرجَع إليك',
        'Receipt returned to you',
        (d) => d.returnedAt ?? d.createdAt,
      ),
      ...map(
        shortages,
        'receipt.shortage',
        'عجز استلام في انتظار قرار',
        'Receipt shortage awaiting a decision',
        (d) => d.postedAt ?? d.createdAt,
      ),
    ];
  }
}
