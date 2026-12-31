import { randomInt } from 'node:crypto';
import type { Env } from '../../config/env';

/** No 0, 1, I, L, O or U: nobody can misread a code that is typed from the paper. */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
const SHAPE = new RegExp(`^[${ALPHABET}]{8}$`);

export const newTagCode = () =>
  Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');

/** The code as it is stored, or null when it cannot be one. */
export function tagCode(typed: string): string | null {
  const code = typed.trim().toUpperCase();
  return SHAPE.test(code) ? code : null;
}

/** What the square code on a card holds, so that the phone's own camera opens the page. */
export function tagUrl(env: Pick<Env, 'APP_URL' | 'CORS_ORIGIN'>, code: string): string {
  const app = env.APP_URL ?? env.CORS_ORIGIN.split(',')[0].trim();
  return `${app.replace(/\/+$/, '')}/c/${code}`;
}
