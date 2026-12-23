/** Keys that must never reach the audit log, at any depth. Compared case-insensitively. */
const REDACTED_KEYS = new Set(
  [
    'passwordHash',
    'password',
    'currentPassword',
    'newPassword',
    'temporaryPassword',
    'refreshTokenHash',
    'refreshToken',
    'accessToken',
    'token',
    'secret',
    'authorization',
    'cookie',
    // Derived column (normalised name + code): noise in a diff, rebuilt on every write.
    'searchText',
  ].map((k) => k.toLowerCase()),
);

export function redact<T>(value: T): T {
  if (Array.isArray(value)) return value.map(redact) as unknown as T;
  if (value instanceof Date) return value;
  // Prisma Decimal and friends: keep them as their JSON form instead of copying their internals.
  if (value && typeof value === 'object' && typeof (value as { toJSON?: unknown }).toJSON === 'function')
    return (value as unknown as { toJSON(): unknown }).toJSON() as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (REDACTED_KEYS.has(k.toLowerCase())) continue;
      out[k] = redact(v);
    }
    return out as T;
  }
  return value;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Keeps only the fields that changed, on both sides. Non-objects pass through untouched. */
export function changedOnly(before: unknown, after: unknown): { before: unknown; after: unknown } {
  const isObj = (v: unknown): v is Record<string, unknown> =>
    !!v && typeof v === 'object' && !Array.isArray(v);
  if (!isObj(before) || !isObj(after)) return { before, after };
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (same(before[k], after[k])) continue;
    if (k in before) b[k] = before[k];
    if (k in after) a[k] = after[k];
  }
  return { before: b, after: a };
}

const NAME_PAIRS: [string, string][] = [
  ['nameAr', 'nameEn'],
  ['fullNameAr', 'fullNameEn'],
  ['variantNameAr', 'variantNameEn'],
];

/**
 * When either name of a pair changed, keep BOTH names in the diff, so the row reads
 * "Arabic and English" however only one of them was edited.
 */
export function keepNamePairs(
  diff: { before: unknown; after: unknown },
  before: unknown,
  after: unknown,
): { before: unknown; after: unknown } {
  const isObj = (v: unknown): v is Record<string, unknown> =>
    !!v && typeof v === 'object' && !Array.isArray(v);
  if (!isObj(diff.before) || !isObj(diff.after) || !isObj(before) || !isObj(after)) return diff;
  const b = { ...diff.before };
  const a = { ...diff.after };
  for (const pair of NAME_PAIRS) {
    if (!pair.some((k) => k in b || k in a)) continue;
    for (const k of pair) {
      if (k in before) b[k] = before[k];
      if (k in after) a[k] = after[k];
    }
  }
  return { before: b, after: a };
}
