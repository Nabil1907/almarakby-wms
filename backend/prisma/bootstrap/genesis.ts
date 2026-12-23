import type { PrismaClient } from '@prisma/client';
import { computeAuditHash, type HashedAuditRow } from '../../src/modules/audit/audit-hash';

/** The first link of the audit chain. Does nothing when the log already has rows. */
export async function seedAuditGenesis(prisma: PrismaClient): Promise<void> {
  if ((await prisma.auditLog.count()) > 0) return;
  const occurredAt = new Date();
  const row: HashedAuditRow = {
    occurredAt: occurredAt.toISOString(),
    userId: null,
    viaDelegation: false,
    action: 'system.bootstrap',
    entityType: 'System',
    entityId: null,
    factoryId: null,
    before: null,
    after: null,
    result: 'SUCCESS',
    reason: 'system bootstrap',
    ip: null,
    userAgent: null,
    requestId: null,
    prevHash: null,
  };
  await prisma.auditLog.create({
    data: {
      occurredAt,
      action: row.action,
      entityType: row.entityType,
      result: 'SUCCESS',
      reason: row.reason,
      prevHash: null,
      hash: computeAuditHash(row),
    },
  });
}
