import { Injectable } from '@nestjs/common';
import { TransactionManager } from '../../prisma/transaction-manager';
import { PermissionService } from '../rbac/permission.service';
import { docNoOf } from '../stock/stock-view';
import type { TaskItem, TaskProvider } from '../tasks/task.types';

/** Receipts waiting for a user: confirm, returned to me, shortage to decide. */
@Injectable()
export class ReceiptsTaskProvider implements TaskProvider {
  constructor(
    private readonly tx: TransactionManager,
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
        ? this.tx.client.document.findMany({
            where: {
              type: 'RECEIPT',
              status: 'PENDING_CONFIRM',
              createdById: { not: userId },
              ...(confirmFactories === 'ALL' ? {} : { factoryId: { in: [...confirmFactories] } }),
            },
            include: { factory: true },
          })
        : [],
      this.tx.client.document.findMany({
        where: { type: 'RECEIPT', status: 'RETURNED', createdById: userId },
        include: { factory: true },
      }),
      shortageFactories === 'ALL' || shortageFactories.size > 0
        ? this.tx.client.document.findMany({
            where: {
              type: 'RECEIPT',
              status: 'SHORTAGE_PENDING',
              ...(shortageFactories === 'ALL' ? {} : { factoryId: { in: [...shortageFactories] } }),
            },
            include: { factory: true },
          })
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
