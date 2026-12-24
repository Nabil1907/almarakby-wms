import { useSyncExternalStore } from 'react';
import { applyLang } from './lang';
import { api, refreshSession, setAccessToken, setAuthLostHandler } from './api';

export interface AuthUser {
  id: string;
  username: string;
  fullNameAr: string;
  fullNameEn: string;
  phone?: string | null;
  photoId?: string | null;
  preferredLanguage?: 'ar' | 'en';
  mustChangePassword: boolean;
  isSuperAdmin?: boolean;
}

interface AuthState {
  status: 'loading' | 'anonymous' | 'authenticated';
  user: AuthUser | null;
}

let state: AuthState = { status: 'loading', user: null };
const listeners = new Set<() => void>();
const set = (next: AuthState) => {
  state = next;
  listeners.forEach((l) => l());
};

export const authStore = {
  get: () => state,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  /** On page load: the refresh cookie (if any) gives a new access token, then /me gives the profile. */
  async restore(): Promise<void> {
    const session = await refreshSession();
    if (!session) return set({ status: 'anonymous', user: null });
    await authStore.loadUser();
  },

  async loadUser(): Promise<void> {
    try {
      const user = await api<AuthUser>('/me');
      // The user's saved language wins over the browser's, right away (no reload).
      if (user.preferredLanguage) applyLang(user.preferredLanguage);
      set({ status: 'authenticated', user });
    } catch {
      set({ status: 'anonymous', user: null });
    }
  },

  async signIn(username: string, password: string): Promise<void> {
    const session = await api<{ accessToken: string }>('/auth/login', {
      method: 'POST',
      json: { username, password },
    });
    setAccessToken(session.accessToken);
    await authStore.loadUser();
  },

  async signOut(): Promise<void> {
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
    authStore.clear();
  },

  clear() {
    setAccessToken(null);
    set({ status: 'anonymous', user: null });
  },
};

// A 401 whose refresh also failed means the session is gone.
setAuthLostHandler(() => authStore.clear());

export function useAuth(): AuthState {
  return useSyncExternalStore(authStore.subscribe, authStore.get);
}
