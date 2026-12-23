import { Injectable } from '@nestjs/common';
import type { PermissionKey } from '../../common/permissions';
import { PermissionService } from '../rbac/permission.service';
import { docNoOf } from '../stock/stock-view';
import type { TaskItem, TaskProvider } from '../tasks/task.types';
import { ApprovalRepository } from './approval.repository';
import { docTypeLabel } from './doc-type-labels';

/**
 * Every module's "waiting for approval" items in one place: every `ApprovalRule` writes a
 * PENDING `Approval` row (ApprovalService.request), each module's own `/.../:id/decide`-style
 * endpoint still does the real decision — this only surfaces what's pending and who can act on
 * it, the same way the receipts/finished-issue providers surface their own module's queues.
 */
@Injectable()
export class ApprovalTaskProvider implements TaskProvider {
  constructor(
    private readonly approvals: ApprovalRepository,
    private readonly perms: PermissionService,
  ) {}

  async tasksFor(userId: string): Promise<TaskItem[]> {
    const pending = await this.approvals.findPendingNotCreatedBy(userId);
    if (pending.length === 0) return [];

    const snap = await this.perms.snapshot(userId);
    const canActOn = (key: string, factoryId: string): boolean => {
      const scopes = snap.permissions[key as PermissionKey]?.scopes ?? [];
      return scopes.some(
        (s) => s.type === 'ALL' || (s.type === 'FACTORY' && s.factoryId === factoryId),
      );
    };

    const items: TaskItem[] = [];
    for (const a of pending) {
      // A receipt's approval is its shortage, which ReceiptsTaskProvider already lists.
      if (a.document.type === 'RECEIPT') continue;
      if (!canActOn(a.rule.requiredPermission, a.document.factoryId)) continue;
      const label = docTypeLabel(a.document.type);
      items.push({
        type: `approval.${a.document.type.toLowerCase()}`,
        documentId: a.documentId,
        docNo: docNoOf(a.document) ?? '—',
        titleAr: `${label.ar} في انتظار الاعتماد`,
        titleEn: `${label.en} awaiting approval`,
        factoryId: a.document.factoryId,
        since: a.createdAt,
      });
    }
    return items;
  }
}
