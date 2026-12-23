import { getLang } from '../lib/lang';
import { ar } from './ar';
import type { Dict } from './dict';
import { en } from './en';

const dicts: Record<'ar' | 'en', Dict> = { ar, en };

const isPlain = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function resolve(path: string[]): unknown {
  let cur: unknown = dicts[getLang()];
  for (const k of path) cur = (cur as Record<string, unknown> | undefined)?.[k];
  return cur;
}

/**
 * A view of the current language's dictionary. Nested objects are lazy, so
 * `const t = S.md` at the top of a file still follows the language. The app remounts on a
 * language change (see Providers), so every component re-reads its strings.
 */
function lazy(path: string[]): unknown {
  return new Proxy(
    {},
    {
      get: (_t, key) => {
        if (typeof key === 'symbol') return undefined;
        const next = [...path, key];
        const v = resolve(next);
        return isPlain(v) ? lazy(next) : v;
      },
      has: (_t, key) => typeof key === 'string' && key in (resolve(path) as object),
      ownKeys: () => Reflect.ownKeys(resolve(path) as object),
      getOwnPropertyDescriptor: (_t, key) =>
        typeof key === 'string'
          ? { enumerable: true, configurable: true, value: lazy([...path, key]) as never }
          : undefined,
    },
  );
}

/** All UI strings, in the current language. Never import ar.ts or en.ts from a component. */
export const S = lazy([]) as Dict;

/** For a component that wants the dictionary explicitly (same object as `S`). */
export const useT = (): Dict => S;

/** A label in both languages, whatever the UI language (printed paper goes to people who read either). */
export interface Bi {
  ar: string;
  en: string;
}
export const both = (pick: (d: Dict) => string): Bi => ({ ar: pick(ar), en: pick(en) });
