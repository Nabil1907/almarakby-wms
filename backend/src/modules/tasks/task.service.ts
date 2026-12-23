import { Inject, Injectable } from '@nestjs/common';
import { PermissionService } from '../rbac/permission.service';
import { TASK_PROVIDERS, type TaskItem, type TaskProvider } from './task.types';

/** Aggregates every module's "waiting for you" items, sorted oldest first. */
@Injectable()
export class TaskService {
  constructor(
    @Inject(TASK_PROVIDERS) private readonly providers: TaskProvider[],
    private readonly perms: PermissionService,
  ) {}

  async tasksFor(userId: string): Promise<TaskItem[]> {
    const lists = await Promise.all(this.providers.map((p) => p.tasksFor(userId)));
    const tasks = lists.flat().sort((a, b) => a.since.getTime() - b.since.getTime());
    const snap = await this.perms.snapshot(userId);
    const canSeeValue = (snap.permissions['prices.view']?.scopes.length ?? 0) > 0;
    return canSeeValue ? tasks : tasks.map(({ value: _value, ...t }) => t);
  }
}
