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

/**
 * "Run this in one transaction", without the caller ever seeing Prisma. Services call `run`; every repository
 * reads `client`, which is the active transaction when there is one and the normal client otherwise. The active
 * transaction travels in AsyncLocalStorage, so nobody passes a `tx` object around.
 */
@Injectable()
export class TransactionManager {
  private readonly active = new AsyncLocalStorage<Prisma.TransactionClient>();

  constructor(private readonly prisma: PrismaService) {}

  /** For repositories only (`scripts/check-layers.ts` enforces it). */
  get client(): Prisma.TransactionClient {
    return this.active.getStore() ?? this.prisma;
  }

  /** Commits when `work` resolves and rolls everything back when it throws. Inside a transaction it joins that one. */
  run<T>(work: () => Promise<T>, options?: TransactionOptions): Promise<T> {
    return this.active.getStore() ? work() : this.runSeparately(work, options);
  }

  /** Always a transaction of its own: what it writes stays even if the caller's transaction rolls back. */
  runSeparately<T>(work: () => Promise<T>, options?: TransactionOptions): Promise<T> {
    return this.prisma.$transaction((tx) => this.active.run(tx, work), options);
  }
}
