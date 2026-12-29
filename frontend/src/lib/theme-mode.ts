import { useCallback, useEffect, useState } from 'react';

export type ThemeMode = 'system' | 'light' | 'dark';
const key = (userId?: string) => `wms-theme:${userId ?? 'anon'}`;

/** Light until the person chooses otherwise, whatever the computer is set to. */
export function readThemeMode(userId?: string): ThemeMode {
  const v = typeof localStorage !== 'undefined' ? localStorage.getItem(key(userId)) : null;
  return v === 'system' || v === 'dark' ? v : 'light';
}

/** `system` removes the override so the OS setting decides (tokens.css). */
export function applyThemeMode(mode: ThemeMode): void {
  const root = document.documentElement;
  if (mode === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', mode);
  root.style.colorScheme = mode === 'system' ? '' : mode;
}

/** The manual override is saved per user. */
export function useThemeMode(userId?: string) {
  const [mode, setMode] = useState<ThemeMode>(() => readThemeMode(userId));
  useEffect(() => setMode(readThemeMode(userId)), [userId]);
  useEffect(() => applyThemeMode(mode), [mode]);
  const set = useCallback(
    (next: ThemeMode) => {
      localStorage.setItem(key(userId), next);
      setMode(next);
    },
    [userId],
  );
  return [mode, set] as const;
}
