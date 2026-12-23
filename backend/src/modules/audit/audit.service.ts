import '../../common/bigint-json';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuditResult, AuditLog } from '@prisma/client';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { computeAuditHash, type HashedAuditRow } from './audit-hash';
import { changedOnly, keepNamePairs, redact } from './redact';

/** Fixed key for the transaction-level advisory lock that serializes writes to the chain. */
const AUDIT_CHAIN_LOCK = 727071001;

export interface AuditEntry {
  /** A permission key (`sales.approve`) or an event (`auth.login`). */
  action: string;
  entityType: string;
  entityId?: string | null;
  factoryId?: string | null;
  before?: unknown;
  after?: unknown;
  result?: AuditResult;
  reason?: string | null;
  /** For events with no authenticated request (login, refresh, logout). */
  actorUserId?: string | null;
}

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
  select: { id: true, username: true, fullNameAr: true, fullNameEn: true },
} as const;

@Injectable()
export class AuditService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly ctx: RequestContext,
  ) {}

  /**
   * Writes one audit row inside the caller's transaction, so the row and the change
   * commit or fail together. Takes an advisory lock to keep the hash chain linear.
   */
  async record(entry: AuditEntry): Promise<void> {
    await this.tx.client.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(${AUDIT_CHAIN_LOCK})`);
    const last = await this.tx.client.auditLog.findFirst({
      orderBy: { id: 'desc' },
      select: { hash: true },
    });

    const diff =
      entry.before !== undefined && entry.after !== undefined
        ? keepNamePairs(
            changedOnly(redact(entry.before), redact(entry.after)),
            redact(entry.before),
            redact(entry.after),
          )
        : { before: redact(entry.before ?? null), after: redact(entry.after ?? null) };

    const occurredAt = new Date();
    const row: HashedAuditRow = {
      occurredAt: occurredAt.toISOString(),
      userId: entry.actorUserId ?? this.ctx.userId ?? null,
      viaDelegation: this.ctx.viaDelegation,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      factoryId: entry.factoryId ?? null,
      before: diff.before ?? null,
      after: diff.after ?? null,
      result: entry.result ?? 'SUCCESS',
      reason: entry.reason ?? null,
      ip: this.ctx.ip ?? null,
      userAgent: this.ctx.userAgent ?? null,
      requestId: this.ctx.requestId ?? null,
      prevHash: last?.hash ?? null,
    };
    const json = (v: unknown) => (v === null ? Prisma.DbNull : (v as Prisma.InputJsonValue));
    await this.tx.client.auditLog.create({
      data: {
        ...row,
        occurredAt,
        result: row.result as AuditResult,
        before: json(row.before),
        after: json(row.after),
        hash: computeAuditHash(row),
      },
    });
  }

  /** For events with no business transaction (a denied request, a failed login). */
  async recordStandalone(entry: AuditEntry): Promise<void> {
    await this.tx.runSeparately(() => this.record(entry));
  }

  /** Never throws: used while another error is already being handled. */
  async recordStandaloneSafe(entry: AuditEntry): Promise<void> {
    try {
      await this.recordStandalone(entry);
    } catch {
      /* the original error matters more than a failed audit write */
    }
  }

  private where(f: AuditFilter): Prisma.AuditLogWhereInput {
    return {
      userId: f.userId,
      action: f.action,
      entityType: f.entityType,
      entityId: f.entityId,
      factoryId: f.factoryId,
      result: f.result,
      occurredAt: f.from || f.to ? { gte: f.from, lte: f.to } : undefined,
    };
  }

  async list(filter: AuditFilter, cursor: bigint | undefined, limit = 50) {
    const rows = await this.tx.client.auditLog.findMany({
      where: { ...this.where(filter), ...(cursor ? { id: { lt: cursor } } : {}) },
      orderBy: { id: 'desc' },
      take: limit + 1,
      include: { user: userSelect },
      omit: { before: true, after: true },
    });
    const items = rows.slice(0, limit);
    return {
      items,
      nextCursor: rows.length > limit ? items[items.length - 1].id.toString() : null,
    };
  }

  get(id: bigint) {
    return this.tx.client.auditLog.findUnique({ where: { id }, include: { user: userSelect } });
  }

  async exportRows(filter: AuditFilter, max = 50_000) {
    return this.tx.client.auditLog.findMany({
      where: this.where(filter),
      orderBy: { id: 'desc' },
      take: max,
      include: { user: userSelect },
    });
  }

  /**
   * Walks `[afterId+1 .. toId]` in batches of `BATCH` (never loads the whole table at once),
   * recomputing every hash from `seedHash` (the hash the row right before `afterId` ended on, or
   * null to start from the beginning of the chain). `onProgress` is called after every batch, for
   * the background full-check job.
   */
  private async walk(
    afterId: bigint | null,
    toId: bigint | null,
    seedHash: string | null,
    onProgress?: (checked: number) => void,
  ): Promise<{
    ok: boolean;
    checked: number;
    firstBrokenId?: string;
    lastId?: bigint;
    lastHash?: string;
  }> {
    const BATCH = 5000;
    let checked = 0;
    let prevHash = seedHash;
    let cursor = afterId ?? undefined;
    let lastId: bigint | undefined;
    let lastHash: string | undefined;
    for (;;) {
      const rows: AuditLog[] = await this.tx.client.auditLog.findMany({
        where: {
          ...(cursor ? { id: { gt: cursor } } : {}),
          ...(toId !== null ? { id: { lte: toId } } : {}),
        },
        orderBy: { id: 'asc' },
        take: BATCH,
      });
      if (rows.length === 0) return { ok: true, checked, lastId, lastHash };
      for (const r of rows) {
        const hashed: HashedAuditRow = {
          occurredAt: r.occurredAt.toISOString(),
          userId: r.userId,
          viaDelegation: r.viaDelegation,
          action: r.action,
          entityType: r.entityType,
          entityId: r.entityId,
          factoryId: r.factoryId,
          before: r.before,
          after: r.after,
          result: r.result,
          reason: r.reason,
          ip: r.ip,
          userAgent: r.userAgent,
          requestId: r.requestId,
          prevHash: r.prevHash,
        };
        if (r.prevHash !== prevHash || computeAuditHash(hashed) !== r.hash) {
          return { ok: false, checked, firstBrokenId: r.id.toString() };
        }
        prevHash = r.hash;
        lastId = r.id;
        lastHash = r.hash;
        checked++;
        cursor = r.id;
      }
      onProgress?.(checked);
      if (rows.length < BATCH) return { ok: true, checked, lastId, lastHash };
    }
  }

  private async latestCheckpoint() {
    return this.tx.client.auditCheckpoint.findFirst({ orderBy: { verifiedAt: 'desc' } });
  }

  /** `POST /audit/verify` with no query: only the rows after the last checkpoint. Saves a new one. */
  async verifyIncremental(): Promise<{ ok: boolean; checked: number; firstBrokenId?: string }> {
    const checkpoint = await this.latestCheckpoint();
    const res = await this.walk(checkpoint?.lastId ?? null, null, checkpoint?.lastHash ?? null);
    // Saved even when a difference was found further on: everything up to lastId is still known-good.
    if (res.lastId !== undefined && res.lastHash !== undefined) {
      await this.tx.client.auditCheckpoint.create({
        data: { lastId: res.lastId, lastHash: res.lastHash, rowsChecked: res.checked },
      });
    }
    return { ok: res.ok, checked: res.checked, firstBrokenId: res.firstBrokenId };
  }

  /** `?from=&to=`: checks just that id range. Does not touch the checkpoint. */
  async verifyRange(
    fromId: bigint,
    toId: bigint,
  ): Promise<{ ok: boolean; checked: number; firstBrokenId?: string }> {
    const before = await this.tx.client.auditLog.findFirst({
      where: { id: { lt: fromId } },
      orderBy: { id: 'desc' },
    });
    const res = await this.walk(fromId - 1n, toId, before?.hash ?? null);
    return { ok: res.ok, checked: res.checked, firstBrokenId: res.firstBrokenId };
  }

  /** `?full=true`: the whole table, from the very start. Saves a new checkpoint when clean through the end. */
  async verifyFull(
    onProgress?: (checked: number) => void,
  ): Promise<{ ok: boolean; checked: number; firstBrokenId?: string }> {
    const res = await this.walk(null, null, null, onProgress);
    if (res.lastId !== undefined && res.lastHash !== undefined) {
      await this.tx.client.auditCheckpoint.create({
        data: { lastId: res.lastId, lastHash: res.lastHash, rowsChecked: res.checked },
      });
    }
    return { ok: res.ok, checked: res.checked, firstBrokenId: res.firstBrokenId };
  }
}
