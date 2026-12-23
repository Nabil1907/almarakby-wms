import { Injectable } from '@nestjs/common';
import { PermissionService } from '../rbac/permission.service';
import { docNoOf } from '../stock/stock-view';
import type { TaskItem, TaskProvider } from '../tasks/task.types';
import { TransferRepository } from './transfer.repository';

/** تحويل وصل ناقص: one task per transfer until somebody decides, for whoever may decide. */
@Injectable()
export class TransferTaskProvider implements TaskProvider {
  constructor(
    private readonly transfers: TransferRepository,
    private readonly perms: PermissionService,
  ) {}

  async tasksFor(userId: string): Promise<TaskItem[]> {
    const snap = await this.perms.snapshot(userId);
    const scopes = snap.permissions['transfers.decide_diff']?.scopes ?? [];
    const all = scopes.some((s) => s.type === 'ALL');
    const factoryIds = new Set(scopes.filter((s) => s.type === 'FACTORY').map((s) => s.factoryId!));
    if (!all && factoryIds.size === 0) return [];

    const docs = await this.transfers.findUndecidedDifferences(all ? 'ALL' : factoryIds);
    return docs.map((d) => ({
      type: 'transfer.difference',
      documentId: d.id,
      docNo: docNoOf(d) ?? '—',
      titleAr: 'فرق تحويل مستني قرارك',
      titleEn: 'Transfer difference awaiting your decision',
      factoryId: d.factoryId,
      since: d.updatedAt,
    }));
  }
}
