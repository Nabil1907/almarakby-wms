import { Injectable } from '@nestjs/common';
import type { PermissionKey } from '../../common/permissions';
import { PermissionService } from '../rbac/permission.service';
import { narrowScope } from '../rbac/visible-scope';
import { docNoOf } from '../stock/stock-view';
import type { TaskItem, TaskProvider } from '../tasks/task.types';
import { TransferRepository } from './transfer.repository';

/**
 * Transfers waiting for a user: to send, to receive, and one that arrived short until somebody decides.
 * Whoever approves transfers may send and receive too, but that is the stores' work: no task for it.
 */
@Injectable()
export class TransferTaskProvider implements TaskProvider {
  constructor(
    private readonly transfers: TransferRepository,
    private readonly perms: PermissionService,
  ) {}

  async tasksFor(userId: string): Promise<TaskItem[]> {
    const snap = await this.perms.snapshot(userId);
    const scopesOf = (key: PermissionKey) => snap.permissions[key]?.scopes ?? [];
    const approves = scopesOf('transfers.approve').length > 0;
    const send = approves ? null : narrowScope(scopesOf('transfers.send'));
    const receive = approves ? null : narrowScope(scopesOf('transfers.receive'));
    const scopes = scopesOf('transfers.decide_diff');
    const all = scopes.some((s) => s.type === 'ALL');
    const factoryIds = new Set(scopes.filter((s) => s.type === 'FACTORY').map((s) => s.factoryId!));

    const [toSend, toReceive, short] = await Promise.all([
      send ? this.transfers.findToSend(send) : [],
      receive ? this.transfers.findToReceive(receive) : [],
      all || factoryIds.size > 0
        ? this.transfers.findUndecidedDifferences(all ? 'ALL' : factoryIds)
        : [],
    ]);
    const task = (
      d: (typeof short)[number],
      type: string,
      titleAr: string,
      titleEn: string,
      factoryId = d.factoryId,
    ): TaskItem => ({
      type,
      documentId: d.id,
      docNo: docNoOf(d) ?? '—',
      titleAr,
      titleEn,
      factoryId,
      since: d.updatedAt,
    });
    return [
      ...toSend.map((d) =>
        task(d, 'transfer.send', 'تحويل اتوافق عليه ومستني تبعته', 'Approved transfer to send'),
      ),
      ...toReceive.map((d) =>
        task(
          d,
          'transfer.receive',
          'تحويل في الطريق مستني تستلمه',
          'Transfer on the way, to receive',
          d.toWarehouse?.factoryId,
        ),
      ),
      ...short.map((d) =>
        task(
          d,
          'transfer.difference',
          'فرق تحويل مستني قرارك',
          'Transfer difference awaiting your decision',
        ),
      ),
    ];
  }
}
