import { canonicalJson, computeAuditHash, type HashedAuditRow } from './audit-hash';
import { changedOnly, redact } from './redact';

const row: HashedAuditRow = {
  occurredAt: '2026-01-01T00:00:00.000Z',
  userId: 'u',
  viaDelegation: false,
  action: 'a',
  entityType: 'T',
  entityId: null,
  factoryId: null,
  before: null,
  after: { x: 1 },
  result: 'SUCCESS',
  reason: null,
  ip: null,
  userAgent: null,
  requestId: null,
  prevHash: null,
};

describe('canonicalJson / hash', () => {
  it('ignores key order and treats undefined as absent', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [3, { z: 1, y: 2 }] } })).toBe(
      canonicalJson({ a: { c: [3, { y: 2, z: 1 }], d: 2 }, b: 1 }),
    );
    expect(canonicalJson({ a: 1, b: undefined })).toBe(canonicalJson({ a: 1 }));
  });

  it('chains: the hash depends on prevHash and on every field', () => {
    const h = computeAuditHash(row);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(computeAuditHash({ ...row, prevHash: 'abc' })).not.toBe(h);
    expect(computeAuditHash({ ...row, reason: 'changed' })).not.toBe(h);
    expect(computeAuditHash({ ...row, after: { x: 2 } })).not.toBe(h);
    expect(computeAuditHash({ ...row })).toBe(h);
  });
});

describe('redact / changedOnly', () => {
  it('strips secrets at any depth, case-insensitively', () => {
    expect(
      redact({
        a: 1,
        passwordHash: 'x',
        n: { Token: 't', refreshTokenHash: 'h', ok: [{ password: 'p', v: 2 }] },
      }),
    ).toEqual({
      a: 1,
      n: { ok: [{ v: 2 }] },
    });
  });

  it('keeps only changed fields', () => {
    expect(changedOnly({ a: 1, b: 2, c: 3 }, { a: 1, b: 5, d: 4 })).toEqual({
      before: { b: 2, c: 3 },
      after: { b: 5, d: 4 },
    });
    expect(changedOnly(null, { a: 1 })).toEqual({ before: null, after: { a: 1 } });
  });
});
