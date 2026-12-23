import { Inject, Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { Queue, QueueEvents, Worker } from 'bullmq';
import Redis from 'ioredis';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from './audit.service';

export const VERIFY_QUEUE = 'audit-verify';
const FULL_CHECK_JOB = 'full-check';
const NIGHTLY_JOB = 'nightly-incremental';
export const NIGHTLY_VERIFY_CRON = { pattern: '30 2 * * *', tz: 'Africa/Cairo' } as const;

export interface VerifyJobStatus {
  state: 'unknown' | 'waiting' | 'active' | 'completed' | 'failed';
  progress: number;
  result?: { ok: boolean; checked: number; firstBrokenId?: string };
}

/**
 * Sprint 4 fix 0.5: a full `/audit/verify?full=true` check runs in the background (BullMQ), with
 * progress the screen can poll instead of the request waiting on it. The nightly job (02:30 Cairo)
 * only checks since the last checkpoint and notifies every active super admin on a difference.
 * Does not start in tests (NODE_ENV=test) or when STOCK_JOBS=off, same as the stock integrity job;
 * tests call `AuditService.verifyFull` / `verifyIncremental` directly.
 */
@Injectable()
export class AuditVerifyJob implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(AuditVerifyJob.name);
  private queue?: Queue;
  private worker?: Worker;
  private events?: QueueEvents;
  private connections: Redis[] = [];

  constructor(
    private readonly audit: AuditService,
    private readonly tx: TransactionManager,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async onModuleInit(): Promise<void> {
    if (this.env.NODE_ENV === 'test' || process.env.STOCK_JOBS === 'off') return;
    try {
      const conn = () => {
        const c = new Redis(this.env.REDIS_URL, { maxRetriesPerRequest: null });
        c.on('error', () => undefined);
        this.connections.push(c);
        return c;
      };
      this.queue = new Queue(VERIFY_QUEUE, { connection: conn() });
      this.queue.on('error', () => undefined);
      this.events = new QueueEvents(VERIFY_QUEUE, { connection: conn() });
      this.events.on('error', () => undefined);
      await this.queue.upsertJobScheduler('nightly', NIGHTLY_VERIFY_CRON, { name: NIGHTLY_JOB });
      this.worker = new Worker(
        VERIFY_QUEUE,
        async (job) => {
          if (job.name === NIGHTLY_JOB) return this.runNightly();
          return this.audit.verifyFull((checked) => void job.updateProgress({ checked }));
        },
        { connection: conn(), concurrency: 1 },
      );
      this.worker.on('error', () => undefined);
      this.worker.on('failed', (_job, err) =>
        this.logger.error(`Audit verify job failed: ${err.message}`),
      );
    } catch (e) {
      this.logger.warn(`Could not schedule the audit verify queue: ${(e as Error).message}`);
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close().catch(() => undefined);
    await this.events?.close().catch(() => undefined);
    await this.queue?.close().catch(() => undefined);
    for (const c of this.connections) c.disconnect();
  }

  /** Enqueues a full check and returns its job id right away; the caller polls `status`. */
  async enqueueFullCheck(): Promise<string> {
    if (!this.queue) {
      // No queue (tests, or Redis unavailable at boot): run inline so the feature still works.
      const result = await this.audit.verifyFull();
      return `inline:${JSON.stringify(result)}`;
    }
    const job = await this.queue.add(FULL_CHECK_JOB, {});
    return job.id!;
  }

  async status(jobId: string): Promise<VerifyJobStatus> {
    if (jobId.startsWith('inline:')) {
      return {
        state: 'completed',
        progress: 100,
        result: JSON.parse(jobId.slice('inline:'.length)),
      };
    }
    if (!this.queue) return { state: 'unknown', progress: 0 };
    const job = await this.queue.getJob(jobId);
    if (!job) return { state: 'unknown', progress: 0 };
    const state = (await job.getState()) as VerifyJobStatus['state'];
    const progress =
      typeof job.progress === 'object' ? ((job.progress as { checked?: number }).checked ?? 0) : 0;
    return { state, progress, result: job.returnvalue as VerifyJobStatus['result'] };
  }

  /** The processor behind the nightly repeatable job; also callable directly from tests. */
  async runNightly(): Promise<{ ok: boolean; checked: number; firstBrokenId?: string }> {
    const result = await this.audit.verifyIncremental();
    if (result.ok) return result;
    this.logger.error(`Audit verify: broken chain at id ${result.firstBrokenId}`);
    const admins = await this.tx.client.user.findMany({
      where: { isActive: true, isSuperAdmin: true },
      select: { id: true },
    });
    if (admins.length)
      await this.tx.client.notification.createMany({
        data: admins.map((u) => ({
          userId: u.id,
          type: 'audit.verify_failed',
          channel: 'IN_APP' as const,
          payload: {
            checked: result.checked,
            firstBrokenId: result.firstBrokenId,
          } as unknown as Prisma.InputJsonValue,
        })),
      });
    return result;
  }
}
