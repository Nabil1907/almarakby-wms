import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { TransactionManager } from './transaction-manager';

/** What every repository extends. `db` is the caller's transaction when there is one, else the normal client. */
@Injectable()
export abstract class BaseRepository {
  constructor(private readonly transactions: TransactionManager) {}

  protected get db(): Prisma.TransactionClient {
    return this.transactions.client;
  }
}
