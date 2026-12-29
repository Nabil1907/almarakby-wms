import { AsyncLocalStorage } from 'node:async_hooks';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from './prisma.service';

export interface TransactionOptions {
  /** Milliseconds the whole transaction may take. */
  timeout?: number;
  /** Milliseconds to wait for a free connection. */
  maxWait?: number;
}

interface ActiveTransaction {
  tx: Prisma.TransactionClient;
  beforeCommit: (() => Promise<unknown>)[];
}

/**
 * "Run this in one transaction", without the caller ever seeing Prisma. Services call `run`; every repository
 * reads `client`, which is the active transaction when there is one and the normal client otherwise. The active
 * transaction travels in AsyncLocalStorage, so nobody passes a `tx` object around.
 */
@Injectable()
export class TransactionManager {
  private readonly active = new AsyncLocalStorage<ActiveTransaction>();

  constructor(private readonly prisma: PrismaService) {}

  /** For repositories only (`scripts/check-layers.ts` enforces it). */
  get client(): Prisma.TransactionClient {
    return this.active.getStore()?.tx ?? this.prisma;
  }

  /** Commits when `work` resolves and rolls everything back when it throws. Inside a transaction it joins that one. */
  run<T>(work: () => Promise<T>, options?: TransactionOptions): Promise<T> {
    return this.active.getStore() ? work() : this.runSeparately(work, options);
  }

  /** Always a transaction of its own: what it writes stays even if the caller's transaction rolls back. */
  runSeparately<T>(work: () => Promise<T>, options?: TransactionOptions): Promise<T> {
    return this.prisma.$transaction((tx) => {
      const active: ActiveTransaction = { tx, beforeCommit: [] };
      return this.active.run(active, async () => {
        const result = await work();
        for (const last of active.beforeCommit) await last();
        return result;
      });
    }, options);
  }

  /**
   * Does `work` as the last thing of the running transaction, in the order asked for; at once when there is none.
   * For what takes a lock that everyone needs: held early, it would block the others, and two transactions that take
   * it and another lock in a different order would wait for each other for ever.
   */
  async beforeCommit(work: () => Promise<unknown>): Promise<void> {
    const active = this.active.getStore();
    if (active) active.beforeCommit.push(work);
    else await work();
  }
}
