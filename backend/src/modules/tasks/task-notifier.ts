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
import { DocumentRepository } from '../documents/document.repository';
import { NotificationRepository } from '../notifications/notification.repository';
import { UserRepository } from '../users/user.repository';
import { TaskService } from './task.service';

/** Their own module already tells the user, inside the same transaction. */
const TOLD_BY_MODULE = new Set(['receipt.returned', 'receipt.shortage']);

/** Notifications that ask for something to be done, besides every `approval.*`. The rest is news. */
const TASK_TYPES = [
  'receipt.confirm',
  'receipt.returned',
  'receipt.shortage',
  'receipt.price',
  'transfer.send',
  'transfer.receive',
  'transfer.difference',
  'order.issue',
  'finished_issue.invoice',
  'count.recount',
  'production.receive',
];

/**
 * Puts every new task on the bell of whoever it waits for. The task providers already know who that is, by
 * factory and store, so nothing is decided here a second time. It runs after a change is committed; what one
 * run misses, the next one finds, and the unique key keeps a task from being announced twice.
 * A task that no longer waits, whoever finished, refused or cancelled it, is closed on every bell it reached.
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
    private readonly documents: DocumentRepository,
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
        await this.update();
      } catch (e) {
        this.logger.error(`Could not update the notifications of tasks: ${(e as Error).message}`);
      }
    } while (this.again);
  }

  private async update() {
    // Read before the tasks: whatever is on a bell by now has its document saved too, so a task that is not
    // found below is really over, and not one that came in between.
    const open = await this.notifications.findOpenTasks({ types: TASK_TYPES, prefix: 'approval.' });
    const rows = [];
    const waiting = new Set<string>();
    const active = await this.users.findActiveIds();
    for (const userId of active)
      for (const t of await this.tasks.tasksFor(userId)) {
        waiting.add(`${userId}|${t.type}|${t.documentId}`);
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
      }
    await this.closeFinished(open, new Set(active), waiting, rows);
    if (rows.length === 0) return;
    const told = await this.notifications.findAnnounced([...new Set(rows.map((r) => r.dedupeKey))]);
    await this.notifications.createForTasks(
      rows.filter((r) => !told.has(`${r.userId}|${r.dedupeKey}`)),
    );
  }

  private async closeFinished(
    open: Awaited<ReturnType<NotificationRepository['findOpenTasks']>>,
    active: Set<string>,
    waiting: Set<string>,
    rows: { userId: string; dedupeKey: string }[],
  ) {
    const keys = new Set(rows.map((r) => `${r.userId}|${r.dedupeKey}`));
    const documentOf = (n: (typeof open)[number]) =>
      (n.payload as { documentId?: string | null }).documentId ?? '';
    // A recount is on nobody's task list: it waits as long as its count is open again.
    const recounts = open.filter((n) => n.type === 'count.recount').map(documentOf);
    const counting = new Set(await this.documents.findIdsInStatus(recounts, 'DRAFT'));
    const stillWaits = (n: (typeof open)[number]) => {
      if (n.type === 'count.recount') return counting.has(documentOf(n));
      if (n.dedupeKey) return keys.has(`${n.userId}|${n.dedupeKey}`);
      return waiting.has(`${n.userId}|${n.type}|${documentOf(n)}`);
    };
    await this.notifications.markDone(
      open.filter((n) => active.has(n.userId) && !stillWaits(n)).map((n) => n.id),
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
