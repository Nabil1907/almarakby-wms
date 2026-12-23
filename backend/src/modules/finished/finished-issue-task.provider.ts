import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { PermissionService } from '../rbac/permission.service';
import { docNoOf } from '../stock/stock-view';
import type { TaskItem, TaskProvider } from '../tasks/task.types';

/** إذن صرف مستني فاتورة: posted issues with no invoice yet, for whoever can invoice. */
@Injectable()
export class FinishedIssueTaskProvider implements TaskProvider {
  constructor(
    private readonly prisma: PrismaService,
    private readonly perms: PermissionService,
  ) {}

  async tasksFor(userId: string): Promise<TaskItem[]> {
    const snap = await this.perms.snapshot(userId);
    const scopes = snap.permissions['sales.invoice']?.scopes ?? [];
    const allFactories = scopes.some((s) => s.type === 'ALL');
    const factoryIds = new Set(scopes.filter((s) => s.type === 'FACTORY').map((s) => s.factoryId!));
    if (!allFactories && factoryIds.size === 0) return [];

    const docs = await this.prisma.document.findMany({
      where: {
        type: 'FINISHED_ISSUE',
        status: 'POSTED',
        OR: [{ invoice: null }, { invoice: { status: 'CANCELLED' } }],
        ...(allFactories ? {} : { factoryId: { in: [...factoryIds] } }),
      },
      include: { factory: true },
    });

    return docs.map((d) => ({
      type: 'finished_issue.invoice',
      documentId: d.id,
      docNo: docNoOf(d) ?? '—',
      titleAr: 'إذن صرف مستني فاتورة',
      titleEn: 'Issue awaiting an invoice',
      factoryId: d.factoryId,
      since: d.postedAt ?? d.createdAt,
    }));
  }
}
