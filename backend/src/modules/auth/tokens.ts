import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';

export const ACCESS_TTL_SECONDS = 15 * 60;
export const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const REFRESH_COOKIE = 'refresh_token';

export interface AccessPayload {
  sub: string;
  sid: string;
}

export function signAccessToken(secret: string, payload: AccessPayload): string {
  return jwt.sign(payload, secret, { expiresIn: ACCESS_TTL_SECONDS, algorithm: 'HS256' });
}

/** Returns null for anything invalid or expired. */
export function verifyAccessToken(secret: string, token: string): AccessPayload | null {
  try {
    const p = jwt.verify(token, secret, { algorithms: ['HS256'] }) as Partial<AccessPayload>;
    return typeof p.sub === 'string' && typeof p.sid === 'string'
      ? { sub: p.sub, sid: p.sid }
      : null;
  } catch {
    return null;
  }
}

/** Refresh token = `<sessionId>.<random secret>`; only sha256(token) is stored. */
export function newRefreshToken(sessionId: string): { token: string; hash: string } {
  const token = `${sessionId}.${randomBytes(48).toString('base64url')}`;
  return { token, hash: hashToken(token) };
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function parseRefreshToken(token: unknown): { sessionId: string } | null {
  if (typeof token !== 'string') return null;
  const [sessionId, secret] = token.split('.');
  return /^[0-9a-f-]{36}$/.test(sessionId ?? '') && secret ? { sessionId } : null;
}

export function safeEqualHex(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && timingSafeEqual(x, y);
}
