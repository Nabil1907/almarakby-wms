import { Inject, Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import Redis from 'ioredis';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { ProductionLateService } from './production-late.service';

export const LATE_QUEUE = 'production-late';
export const LATE_CRON = { pattern: '0 8 * * 0-4,6', tz: 'Africa/Cairo' } as const;

/**
 * Schedules the morning notice of late cards (08:00 Cairo, not on a day off) as a BullMQ repeatable job and runs
 * the worker. Like the nightly stock check it does not start in tests or when STOCK_JOBS=off; tests call
 * `ProductionLateService` directly.
 */
@Injectable()
export class ProductionLateJob implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(ProductionLateJob.name);
  private queue?: Queue;
  private worker?: Worker;
  private connections: Redis[] = [];

  constructor(
    private readonly late: ProductionLateService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async onModuleInit(): Promise<void> {
    if (this.env.NODE_ENV === 'test' || process.env.STOCK_JOBS === 'off') return;
    try {
      // BullMQ needs connections that retry forever (maxRetriesPerRequest: null).
      const conn = () => {
        const c = new Redis(this.env.REDIS_URL, { maxRetriesPerRequest: null });
        c.on('error', () => undefined);
        this.connections.push(c);
        return c;
      };
      this.queue = new Queue(LATE_QUEUE, { connection: conn() });
      this.queue.on('error', () => undefined);
      await this.queue.upsertJobScheduler('morning', LATE_CRON, { name: 'late' });
      this.worker = new Worker(LATE_QUEUE, async () => this.late.runDaily(), {
        connection: conn(),
        concurrency: 1,
      });
      this.worker.on('error', () => undefined);
      this.worker.on('failed', (_job, err) =>
        this.logger.error(`The morning job of late cards failed: ${err.message}`),
      );
    } catch (e) {
      // Redis down at boot must not stop the API; /health reports it.
      this.logger.warn(`Could not schedule the morning job of late cards: ${(e as Error).message}`);
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close().catch(() => undefined);
    await this.queue?.close().catch(() => undefined);
    for (const c of this.connections) c.disconnect();
  }
}
