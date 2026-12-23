import { Injectable } from '@nestjs/common';
import { TransactionManager } from '../../prisma/transaction-manager';
import type { PermissionKey } from '../../common/permissions';
import { PermissionService } from '../rbac/permission.service';
import { docNoOf } from '../stock/stock-view';
import type { TaskItem, TaskProvider } from '../tasks/task.types';

const DOC_TYPE_LABELS: Record<string, { ar: string; en: string }> = {
  TRANSFER: { ar: 'تحويل', en: 'Transfer' },
  COUNT: { ar: 'جرد', en: 'Count' },
  OUTWORK: { ar: 'تشغيل خارجي', en: 'Outwork' },
  CUSTOMER_RETURN: { ar: 'مرتجع عميل', en: 'Customer return' },
  SUPPLIER_RETURN: { ar: 'مرتجع مورد', en: 'Supplier return' },
  SCRAP: { ar: 'إهلاك', en: 'Scrap' },
  OPENING_BALANCE: { ar: 'رصيد افتتاحي', en: 'Opening balance' },
  FINISHED_RECEIPT: { ar: 'إذن استلام منتج تام', en: 'Finished receipt' },
  FINISHED_ISSUE: { ar: 'إذن صرف منتج تام', en: 'Finished issue' },
  RECLASSIFICATION: { ar: 'إعادة تصنيف', en: 'Reclassification' },
  FABRIC_ISSUE: { ar: 'إذن صرف قماش', en: 'Fabric issue' },
  CUTTING_RETURN: { ar: 'رجوع بواقي من القص', en: 'Cutting return' },
};

/**
 * Every module's "waiting for approval" items in one place: every `ApprovalRule` writes a
 * PENDING `Approval` row (ApprovalService.request), each module's own `/.../:id/decide`-style
 * endpoint still does the real decision — this only surfaces what's pending and who can act on
 * it, the same way the receipts/finished-issue providers surface their own module's queues.
 */
@Injectable()
export class ApprovalTaskProvider implements TaskProvider {
  constructor(
    private readonly tx: TransactionManager,
    private readonly perms: PermissionService,
  ) {}

  async tasksFor(userId: string): Promise<TaskItem[]> {
    const pending = await this.tx.client.approval.findMany({
      where: { decision: 'PENDING', document: { createdById: { not: userId } } },
      include: { document: { include: { factory: true } }, rule: true },
      orderBy: { createdAt: 'asc' },
    });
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
      if (!canActOn(a.rule.requiredPermission, a.document.factoryId)) continue;
      const label = DOC_TYPE_LABELS[a.document.type] ?? {
        ar: a.document.type,
        en: a.document.type,
      };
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
