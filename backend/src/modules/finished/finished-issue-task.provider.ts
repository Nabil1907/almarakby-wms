import { Injectable } from '@nestjs/common';
import { PermissionService } from '../rbac/permission.service';
import { docNoOf } from '../stock/stock-view';
import type { TaskItem, TaskProvider } from '../tasks/task.types';
import { narrowScope } from '../rbac/visible-scope';
import { InvoiceRepository } from '../sales/invoice.repository';

/** إذن صرف مستني فاتورة: posted issues of finished goods and sold fabric with no invoice yet, for whoever can invoice. */
@Injectable()
export class FinishedIssueTaskProvider implements TaskProvider {
  constructor(
    private readonly invoices: InvoiceRepository,
    private readonly perms: PermissionService,
  ) {}

  async tasksFor(userId: string): Promise<TaskItem[]> {
    const snap = await this.perms.snapshot(userId);
    const scopes = snap.permissions['sales.invoice']?.scopes ?? [];
    const seen = narrowScope(scopes);
    if (!seen) return [];
    const docs = await this.invoices.findIssuesAwaitingInvoice(seen);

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
