import { Injectable } from '@nestjs/common';
import { PermissionService } from '../rbac/permission.service';
import { narrowScope } from '../rbac/visible-scope';
import type { TaskItem, TaskProvider } from '../tasks/task.types';
import { ProductionHandoverRepository } from './production-handover.repository';
import { seriesNoOf } from './production-ledger.service';

/** Suits that wait to be counted, for whoever receives finished goods in that store. */
@Injectable()
export class StoreTaskProvider implements TaskProvider {
  constructor(
    private readonly handovers: ProductionHandoverRepository,
    private readonly perms: PermissionService,
  ) {}

  async tasksFor(userId: string): Promise<TaskItem[]> {
    const { permissions } = await this.perms.snapshot(userId);
    const scope = narrowScope(permissions['finished.receive']?.scopes ?? []);
    if (!scope) return [];
    return (await this.handovers.findPendingForStores(scope)).map((h) => ({
      type: 'production.receive',
      documentId: h.id,
      docNo: seriesNoOf(h.series),
      titleAr: 'بدل جاهزة مستنية استلام',
      titleEn: 'Finished suits waiting to be received',
      factoryId: h.series.factoryId,
      since: h.createdAt,
    }));
  }
}
