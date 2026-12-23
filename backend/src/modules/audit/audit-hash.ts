import { createHash } from 'node:crypto';

/** JSON with sorted keys, so the same content always hashes the same. */
export function canonicalJson(value: unknown): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .sort()
    .filter((k) => obj[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
    .join(',')}}`;
}

/** The audit row fields that are hashed (everything except `id` and `hash`). */
export interface HashedAuditRow {
  occurredAt: string;
  userId: string | null;
  viaDelegation: boolean;
  action: string;
  entityType: string;
  entityId: string | null;
  factoryId: string | null;
  before: unknown;
  after: unknown;
  result: string;
  reason: string | null;
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
  prevHash: string | null;
}

/** hash = sha256(prevHash + canonicalJson(row without hash)) */
export function computeAuditHash(row: HashedAuditRow): string {
  return createHash('sha256')
    .update((row.prevHash ?? '') + canonicalJson(row))
    .digest('hex');
}
