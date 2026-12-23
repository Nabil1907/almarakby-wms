import { Inject, Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import Redis from 'ioredis';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { StockIntegrityService } from './stock-integrity.service';

export const INTEGRITY_QUEUE = 'stock-integrity';
export const INTEGRITY_CRON = { pattern: '0 2 * * *', tz: 'Africa/Cairo' } as const;

/**
 * Schedules the nightly check (02:00 Cairo) as a BullMQ repeatable job and runs the worker.
 * It does not start in tests (NODE_ENV=test) or when STOCK_JOBS=off; tests call
 * `StockIntegrityService.runNightly()` (the processor) directly.
 */
@Injectable()
export class StockIntegrityJob implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(StockIntegrityJob.name);
  private queue?: Queue;
  private worker?: Worker;
  private connections: Redis[] = [];

  constructor(
    private readonly integrity: StockIntegrityService,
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
      this.queue = new Queue(INTEGRITY_QUEUE, { connection: conn() });
      this.queue.on('error', () => undefined);
      await this.queue.upsertJobScheduler('nightly', INTEGRITY_CRON, { name: 'check' });
      this.worker = new Worker(INTEGRITY_QUEUE, async () => (await this.integrity.runNightly()).differences.length, { connection: conn(), concurrency: 1 });
      this.worker.on('error', () => undefined);
      this.worker.on('failed', (_job, err) => this.logger.error(`Nightly integrity job failed: ${err.message}`));
    } catch (e) {
      // Redis down at boot must not stop the API; /health reports it.
      this.logger.warn(`Could not schedule the nightly integrity job: ${(e as Error).message}`);
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close().catch(() => undefined);
    await this.queue?.close().catch(() => undefined);
    for (const c of this.connections) c.disconnect();
  }
}
