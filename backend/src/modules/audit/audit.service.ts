import '../../common/bigint-json';
import { Injectable } from '@nestjs/common';
import type { AuditResult } from '@prisma/client';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { computeAuditHash, type HashedAuditRow } from './audit-hash';
import { changedOnly, keepNamePairs, redact } from './redact';
import { AuditRepository, type AuditFilter } from './audit.repository';
import { UserRepository } from '../users/user.repository';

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

@Injectable()
export class AuditService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly log: AuditRepository,
    private readonly users: UserRepository,
    private readonly ctx: RequestContext,
  ) {}

  /**
   * Writes one audit row inside the caller's transaction, so the row and the change
   * commit or fail together. It is written last, just before the commit: the lock that keeps
   * the hash chain linear is shared by the whole system.
   */
  async record(entry: AuditEntry): Promise<void> {
    const diff =
      entry.before !== undefined && entry.after !== undefined
        ? keepNamePairs(
            changedOnly(redact(entry.before), redact(entry.after)),
            redact(entry.before),
            redact(entry.after),
          )
        : { before: redact(entry.before ?? null), after: redact(entry.after ?? null) };

    // `redact` copied the values, so what the caller changes later does not matter.
    const what: Omit<HashedAuditRow, 'occurredAt' | 'prevHash'> = {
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
    };
    await this.tx.beforeCommit(async () => {
      const prevHash = await this.log.lockChainAndGetLastHash();
      const occurredAt = new Date();
      const row = { ...what, occurredAt: occurredAt.toISOString(), prevHash };
      await this.log.append(row, occurredAt, computeAuditHash(row));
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

  async list(filter: AuditFilter, cursor: bigint | undefined, limit = 50) {
    const rows = await this.log.findPage(filter, cursor, limit + 1);
    const items = rows.slice(0, limit);
    return {
      items,
      nextCursor: rows.length > limit ? items[items.length - 1].id.toString() : null,
    };
  }

  get(id: bigint) {
    return this.log.findById(id);
  }

  /** Everyone who can appear in the log, for its user filter. */
  actors() {
    return this.users.findAllNames();
  }

  exportRows(filter: AuditFilter, max = 50_000) {
    return this.log.findForExport(filter, max);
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
      const rows = await this.log.findChainBatch(cursor, toId, BATCH);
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

  /** `POST /audit/verify` with no query: only the rows after the last checkpoint. Saves a new one. */
  async verifyIncremental(): Promise<{ ok: boolean; checked: number; firstBrokenId?: string }> {
    const checkpoint = await this.log.findLatestCheckpoint();
    const res = await this.walk(checkpoint?.lastId ?? null, null, checkpoint?.lastHash ?? null);
    // Saved even when a difference was found further on: everything up to lastId is still known-good.
    if (res.lastId !== undefined && res.lastHash !== undefined) {
      await this.log.saveCheckpoint(res.lastId, res.lastHash, res.checked);
    }
    return { ok: res.ok, checked: res.checked, firstBrokenId: res.firstBrokenId };
  }

  /** `?from=&to=`: checks just that id range. Does not touch the checkpoint. */
  async verifyRange(
    fromId: bigint,
    toId: bigint,
  ): Promise<{ ok: boolean; checked: number; firstBrokenId?: string }> {
    const hashBefore = await this.log.findHashBefore(fromId);
    const res = await this.walk(fromId - 1n, toId, hashBefore);
    return { ok: res.ok, checked: res.checked, firstBrokenId: res.firstBrokenId };
  }

  /** `?full=true`: the whole table, from the very start. Saves a new checkpoint when clean through the end. */
  async verifyFull(
    onProgress?: (checked: number) => void,
  ): Promise<{ ok: boolean; checked: number; firstBrokenId?: string }> {
    const res = await this.walk(null, null, null, onProgress);
    if (res.lastId !== undefined && res.lastHash !== undefined) {
      await this.log.saveCheckpoint(res.lastId, res.lastHash, res.checked);
    }
    return { ok: res.ok, checked: res.checked, firstBrokenId: res.firstBrokenId };
  }
}
