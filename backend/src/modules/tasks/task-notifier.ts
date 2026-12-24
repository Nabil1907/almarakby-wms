import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
  OnModuleDestroy,
} from '@nestjs/common';
import { tap, type Observable } from 'rxjs';
import type { AppRequest } from '../../common/request-context';
import { NotificationRepository } from '../notifications/notification.repository';
import { UserRepository } from '../users/user.repository';
import { TaskService } from './task.service';

/** Their own module already tells the user, inside the same transaction. */
const TOLD_BY_MODULE = new Set(['receipt.returned', 'receipt.shortage']);

/**
 * Puts every new task on the bell of whoever it waits for. The task providers already know who that is, by
 * factory and store, so nothing is decided here a second time. It runs after a change is committed; what one
 * run misses, the next one finds, and the unique key keeps a task from being announced twice.
 */
@Injectable()
export class TaskNotifier implements OnModuleDestroy {
  private readonly logger = new Logger(TaskNotifier.name);
  private running: Promise<void> | null = null;
  private again = false;

  constructor(
    private readonly tasks: TaskService,
    private readonly users: UserRepository,
    private readonly notifications: NotificationRepository,
  ) {}

  /** Changes that come while a run is going share the next one. */
  changed(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = this.loop().finally(() => (this.running = null));
    return this.running;
  }

  async onModuleDestroy() {
    this.again = false;
    await this.running;
  }

  private async loop() {
    do {
      this.again = false;
      try {
        await this.announce();
      } catch (e) {
        this.logger.error(`Could not announce tasks: ${(e as Error).message}`);
      }
    } while (this.again);
  }

  private async announce() {
    const rows = [];
    for (const userId of await this.users.findActiveIds())
      for (const t of await this.tasks.tasksFor(userId))
        if (!TOLD_BY_MODULE.has(t.type))
          rows.push({
            userId,
            type: t.type,
            dedupeKey: `${t.type}:${t.documentId}:${t.since.getTime()}`,
            // No value: a price never leaves through a notification.
            payload: {
              documentId: t.documentId,
              titleAr: `${t.titleAr} ${t.docNo}`,
              titleEn: `${t.titleEn} ${t.docNo}`,
            },
          });
    if (rows.length === 0) return;
    const told = await this.notifications.findAnnounced([...new Set(rows.map((r) => r.dedupeKey))]);
    await this.notifications.createForTasks(
      rows.filter((r) => !told.has(`${r.userId}|${r.dedupeKey}`)),
    );
  }
}

/** After every change that succeeded, looks for tasks it created. The answer does not wait for it. */
@Injectable()
export class TaskNotifierInterceptor implements NestInterceptor {
  constructor(private readonly notifier: TaskNotifier) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest<AppRequest>();
    if (req.method === 'GET' || !req.user || req.path.startsWith('/me/')) return next.handle();
    return next.handle().pipe(tap({ complete: () => void this.notifier.changed() }));
  }
}
