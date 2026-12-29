export const API_URL = (import.meta.env.VITE_API_URL ?? 'http://localhost:3000').replace(/\/$/, '');

/** Error body every API error uses: { code, messageAr, messageEn, message (= messageAr), details? } */
export interface ApiErrorBody {
  code: string;
  message: string;
  messageAr?: string;
  messageEn?: string;
  details?: unknown;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
    readonly messageAr?: string,
    readonly messageEn?: string,
  ) {
    super(message);
  }

  /** The message in the UI language; falls back to the other language, then to `message`. */
  localized(lang: 'ar' | 'en'): string {
    const [first, second] =
      lang === 'en' ? [this.messageEn, this.messageAr] : [this.messageAr, this.messageEn];
    return first || second || this.message;
  }
}

export interface SessionPayload {
  accessToken: string;
  expiresIn: number;
  user: {
    id: string;
    username: string;
    fullNameAr: string;
    fullNameEn: string;
    mustChangePassword: boolean;
  };
}

// The access token lives in memory only: never in localStorage or sessionStorage.
let accessToken: string | null = null;
let onAuthLost: (() => void) | null = null;
let refreshing: Promise<SessionPayload | null> | null = null;

export const setAccessToken = (token: string | null) => {
  accessToken = token;
};
export const getAccessToken = () => accessToken;
/** Called when a request got 401 and the refresh failed too: the app should go to /login. */
export const setAuthLostHandler = (fn: (() => void) | null) => {
  onAuthLost = fn;
};

/**
 * Sprint 4 fix 0.1: two tabs refreshing at the same moment both present the same refresh token,
 * which looks like theft to the server unless it is within its grace window. To avoid relying on
 * that window at all, only one tab talks to /auth/refresh at a time (`navigator.locks`), and the
 * token it gets back is shared with the other tabs over a `BroadcastChannel`, so they just wait
 * for it instead of refreshing on their own. Browsers without the Locks API (very old Safari) fall
 * back to the in-tab single-flight below, which still relies on the server's grace window.
 */
const REFRESH_LOCK = 'wms-auth-refresh';
const REFRESH_CHANNEL = 'wms-auth-refresh';
type RefreshMessage = { type: 'refreshed'; payload: SessionPayload | null };
const refreshChannel: BroadcastChannel | null =
  typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(REFRESH_CHANNEL) : null;

/** The user a token belongs to; null for anything that is not one of our tokens. */
function userOf(token: string | null): string | null {
  try {
    const part = token!.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return (JSON.parse(atob(part)) as { sub?: string }).sub ?? null;
  } catch {
    return null;
  }
}

// A refresh ends the session the other tabs still hold, so each of them takes the new token at
// once. Otherwise two open tabs keep ending each other's session. Only for the same user.
refreshChannel?.addEventListener('message', (e: MessageEvent<RefreshMessage>) => {
  const next = e.data?.type === 'refreshed' ? e.data.payload : null;
  if (next && accessToken && userOf(accessToken) === next.user.id) accessToken = next.accessToken;
});

async function doRefreshRequest(): Promise<SessionPayload | null> {
  try {
    const res = await fetch(`${API_URL}/auth/refresh`, { method: 'POST', credentials: 'include' });
    if (!res.ok) {
      accessToken = null;
      return null;
    }
    const body = (await res.json()) as SessionPayload;
    accessToken = body.accessToken;
    return body;
  } catch {
    return null;
  }
}

/** POST /auth/refresh with the httpOnly cookie. Single-flight: concurrent callers share one call. */
export function refreshSession(): Promise<SessionPayload | null> {
  if (refreshing) return refreshing;

  const run = async (): Promise<SessionPayload | null> => {
    if (typeof navigator === 'undefined' || !navigator.locks || !refreshChannel)
      return doRefreshRequest();

    // `ifAvailable: true` never queues: a tab that cannot grab the lock finds out immediately
    // (lock === null) and waits for the broadcast instead of calling the API itself.
    return new Promise<SessionPayload | null>((resolve) => {
      void navigator.locks.request(REFRESH_LOCK, { ifAvailable: true }, async (lock) => {
        if (lock) {
          const result = await doRefreshRequest();
          refreshChannel.postMessage({
            type: 'refreshed',
            payload: result,
          } satisfies RefreshMessage);
          resolve(result);
          return;
        }
        const onMessage = (e: MessageEvent<RefreshMessage>) => {
          if (e.data?.type === 'refreshed') {
            refreshChannel.removeEventListener('message', onMessage);
            // The tab that did the fetch updated its own module-scoped token already; this tab
            // only heard about it, so it must apply the same result to its own state.
            accessToken = e.data.payload?.accessToken ?? null;
            resolve(e.data.payload);
          }
        };
        refreshChannel.addEventListener('message', onMessage);
      });
    });
  };
  refreshing = run().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

export interface RequestOptions extends Omit<RequestInit, 'body'> {
  /** Sent as a JSON body. */
  json?: unknown;
  /** Sent as a multipart body (files). */
  form?: FormData;
}

async function send(path: string, opts: RequestOptions, retried: boolean): Promise<Response> {
  const { json, form, headers, ...init } = opts;
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...init,
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        ...headers,
      },
      body: form ?? (json !== undefined ? JSON.stringify(json) : undefined),
    });
  } catch {
    throw new ApiError(
      0,
      'NETWORK_ERROR',
      'تعذر الاتصال بالخادم',
      undefined,
      'تعذر الاتصال بالخادم',
      'Could not reach the server',
    );
  }
  // 401 on a normal call: refresh once, then retry once. Auth endpoints never retry.
  if (res.status === 401 && !retried && !path.startsWith('/auth/')) {
    if (await refreshSession()) return send(path, opts, true);
    onAuthLost?.();
  }
  return res;
}

async function toError(res: Response): Promise<ApiError> {
  const body: unknown = await res.json().catch(() => undefined);
  const e = (body ?? {}) as Partial<ApiErrorBody>;
  return new ApiError(
    res.status,
    e.code ?? 'UNKNOWN',
    e.messageAr ?? e.message ?? '',
    e.details,
    e.messageAr ?? e.message,
    e.messageEn,
  );
}

export async function api<T = void>(path: string, opts: RequestOptions = {}): Promise<T> {
  const res = await send(path, opts, false);
  if (!res.ok) throw await toError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** For file downloads (the audit export). */
export async function apiBlob(path: string): Promise<Blob> {
  const res = await send(path, {}, false);
  if (!res.ok) throw await toError(res);
  return res.blob();
}

export interface HealthResult {
  status: 'ok' | 'degraded';
  db: 'up' | 'down';
  redis: 'up' | 'down';
  timestamp: string;
}

/**
 * GET /health. A 503 still carries the per-dependency status in `details`, so it is
 * returned as data; only an unreachable API (network error) rejects.
 */
export async function fetchHealth(): Promise<HealthResult> {
  try {
    return await api<HealthResult>('/health');
  } catch (e) {
    if (e instanceof ApiError && e.status === 503 && e.details) return e.details as HealthResult;
    throw e;
  }
}
