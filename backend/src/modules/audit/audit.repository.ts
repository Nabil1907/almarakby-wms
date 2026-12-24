import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuditLog, AuditResult } from '@prisma/client';
import type { HashedAuditRow } from './audit-hash';
import { BaseRepository } from '../../prisma/base.repository';

/** Fixed key for the transaction-level advisory lock that serializes writes to the chain. */
const AUDIT_CHAIN_LOCK = 727071001;

export interface AuditFilter {
  userId?: string;
  action?: string;
  entityType?: string;
  entityId?: string;
  factoryId?: string;
  result?: AuditResult;
  from?: Date;
  to?: Date;
}

const userSelect = {
  select: { id: true, username: true, fullNameAr: true, fullNameEn: true, photoId: true },
} as const;

const filterWhere = (f: AuditFilter): Prisma.AuditLogWhereInput => ({
  userId: f.userId,
  action: f.action,
  entityType: f.entityType,
  entityId: f.entityId,
  factoryId: f.factoryId,
  result: f.result,
  occurredAt: f.from || f.to ? { gte: f.from, lte: f.to } : undefined,
});

@Injectable()
export class AuditRepository extends BaseRepository {
  /**
   * Takes the chain's advisory lock (held until the caller's transaction ends) and returns the hash the
   * next row must point at: two writers can never build on the same row.
   */
  async lockChainAndGetLastHash(): Promise<string | null> {
    await this.db.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(${AUDIT_CHAIN_LOCK})`);
    const last = await this.db.auditLog.findFirst({
      orderBy: { id: 'desc' },
      select: { hash: true },
    });
    return last?.hash ?? null;
  }

  async append(row: HashedAuditRow, occurredAt: Date, hash: string): Promise<void> {
    const json = (v: unknown) => (v === null ? Prisma.DbNull : (v as Prisma.InputJsonValue));
    await this.db.auditLog.create({
      data: {
        ...row,
        occurredAt,
        result: row.result as AuditResult,
        before: json(row.before),
        after: json(row.after),
        hash,
      },
    });
  }

  /** Newest first, below `cursor`, without the before/after payloads. */
  findPage(filter: AuditFilter, cursor: bigint | undefined, take: number) {
    return this.db.auditLog.findMany({
      where: { ...filterWhere(filter), ...(cursor ? { id: { lt: cursor } } : {}) },
      orderBy: { id: 'desc' },
      take,
      include: { user: userSelect },
      omit: { before: true, after: true },
    });
  }

  findForExport(filter: AuditFilter, take: number) {
    return this.db.auditLog.findMany({
      where: filterWhere(filter),
      orderBy: { id: 'desc' },
      take,
      include: { user: userSelect },
    });
  }

  findById(id: bigint) {
    return this.db.auditLog.findUnique({ where: { id }, include: { user: userSelect } });
  }

  /** The next `take` rows of the chain after `afterId`, oldest first, up to and including `toId`. */
  findChainBatch(
    afterId: bigint | undefined,
    toId: bigint | null,
    take: number,
  ): Promise<AuditLog[]> {
    return this.db.auditLog.findMany({
      where: {
        ...(afterId ? { id: { gt: afterId } } : {}),
        ...(toId !== null ? { id: { lte: toId } } : {}),
      },
      orderBy: { id: 'asc' },
      take,
    });
  }

  /** The hash of the last row before `id`; null when `id` starts the chain. */
  async findHashBefore(id: bigint): Promise<string | null> {
    const row = await this.db.auditLog.findFirst({
      where: { id: { lt: id } },
      orderBy: { id: 'desc' },
      select: { hash: true },
    });
    return row?.hash ?? null;
  }

  findLatestCheckpoint() {
    return this.db.auditCheckpoint.findFirst({ orderBy: { verifiedAt: 'desc' } });
  }

  async saveCheckpoint(lastId: bigint, lastHash: string, rowsChecked: number): Promise<void> {
    await this.db.auditCheckpoint.create({ data: { lastId, lastHash, rowsChecked } });
  }
}
