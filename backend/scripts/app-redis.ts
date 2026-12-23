import type Redis from 'ioredis';

/**
 * Only this app's keys: its two job queues and the cached permissions. Other programs may share the same Redis
 * database (on a developer's machine they do), so it is never flushed.
 */
const APP_KEYS = [
  /^bull:(audit-verify|stock-integrity):/,
  /^perm:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/,
];

export async function clearAppKeys(redis: Redis): Promise<number> {
  const mine: string[] = [];
  let cursor = '0';
  do {
    const [next, keys] = await redis.scan(cursor, 'COUNT', 500);
    mine.push(...keys.filter((k) => APP_KEYS.some((p) => p.test(k))));
    cursor = next;
  } while (cursor !== '0');
  const unique = [...new Set(mine)];
  if (unique.length > 0) await redis.del(...unique);
  return unique.length;
}
