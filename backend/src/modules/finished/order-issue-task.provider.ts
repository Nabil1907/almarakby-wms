import { Injectable } from '@nestjs/common';
import { formatGlobalDocNo } from '../documents/numbering/global-numbering.service';
import { PermissionService } from '../rbac/permission.service';
import { narrowScope } from '../rbac/visible-scope';
import { SalesOrderRepository } from '../sales/sales-order.repository';
import type { TaskItem, TaskProvider } from '../tasks/task.types';

type OpenOrder = Awaited<ReturnType<SalesOrderRepository['findOpenWithStock']>>[number];

/**
 * An order waiting to be issued, for whoever issues from a store that has some of it. An order belongs to no
 * factory, so the stock says whose work it is. Whoever approves transfers gets no routine store work.
 */
@Injectable()
export class OrderIssueTaskProvider implements TaskProvider {
  constructor(
    private readonly orders: SalesOrderRepository,
    private readonly perms: PermissionService,
  ) {}

  async tasksFor(userId: string): Promise<TaskItem[]> {
    const { permissions } = await this.perms.snapshot(userId);
    if (permissions['transfers.approve']?.scopes.length) return [];
    const seen = narrowScope(permissions['finished.issue']?.scopes ?? []);
    if (!seen) return [];
    const orders = await this.orders.findOpenWithStock(seen);
    return orders.flatMap((o) => {
      const factoryId = o.lines.map(factoryWithStock).find(Boolean);
      return factoryId
        ? [
            {
              type: 'order.issue',
              documentId: o.id,
              docNo: formatGlobalDocNo('O', o.year, o.number),
              titleAr: 'أوردر مستني يتصرف',
              titleEn: 'Order waiting to be issued',
              factoryId,
              since: o.createdAt,
            },
          ]
        : [];
    });
  }
}

/** A factory that can issue some of what is left on the line. */
function factoryWithStock(line: OpenOrder['lines'][number]): string | undefined {
  const bySize = (line.qtyPiecesBySize as Record<string, number> | null) ?? {};
  const pieces = Object.values(bySize).reduce((sum, n) => sum + Number(n), 0);
  const left =
    line.unit === 'PIECES' ? pieces - line.piecesIssued : (line.qtySets ?? 0) - line.setsIssued;
  if (left <= 0) return undefined;
  return line.item.sizeSkus
    .filter((s) => line.unit !== 'PIECES' || Number(bySize[s.size ?? ''] ?? 0) > 0)
    .flatMap((s) => s.stockBalances)[0]?.warehouse.factoryId;
}
