import { useSyncExternalStore } from 'react';
import { api } from './api';

export type Lang = 'ar' | 'en';
const KEY = 'wms.lang';

function initial(): Lang {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'ar' || saved === 'en') return saved;
  } catch {
    /* no storage */
  }
  return 'ar';
}

let lang: Lang = initial();
const listeners = new Set<() => void>();

export const dirOf = (l: Lang) => (l === 'ar' ? 'rtl' : 'ltr');

function apply(l: Lang) {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('lang', l);
  document.documentElement.setAttribute('dir', dirOf(l));
}
apply(lang);

export const getLang = (): Lang => lang;

/** Applies a language right now (no reload): <html lang dir>, listeners, and a local copy for before login. */
export function applyLang(next: Lang): void {
  if (next === lang) return;
  lang = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    /* no storage */
  }
  apply(next);
  listeners.forEach((l) => l());
}

/** The language switch: apply immediately, then save it on the user (PATCH /me) when signed in. */
export async function changeLanguage(next: Lang, signedIn: boolean): Promise<void> {
  applyLang(next);
  if (signedIn)
    await api('/me', { method: 'PATCH', json: { preferredLanguage: next } }).catch(() => undefined);
}

export function useLang(): Lang {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => lang,
    () => lang,
  );
}

export const useDir = () => dirOf(useLang());

/** Names one after the other, with the comma of the UI language. */
export const joinList = (names: string[]) => names.join(getLang() === 'ar' ? '، ' : ', ');
