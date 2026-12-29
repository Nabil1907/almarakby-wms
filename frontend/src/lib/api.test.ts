import { afterEach, beforeEach, vi } from 'vitest';
import {
  ApiError,
  api,
  fetchHealth,
  getAccessToken,
  setAccessToken,
  setAuthLostHandler,
} from './api';

type Call = { url: string; auth: string | null; method: string };
let calls: Call[];

/** Scripts fetch: handlers are matched by URL suffix and consumed in order. */
function script(handlers: Record<string, (Response | (() => Response))[]>) {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url, auth: headers.Authorization ?? null, method: init?.method ?? 'GET' });
      const key = Object.keys(handlers).find((k) => url.endsWith(k));
      const next = key ? handlers[key].shift() : undefined;
      if (!next) throw new Error(`unexpected fetch ${url}`);
      return typeof next === 'function' ? next() : next;
    }),
  );
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const session = (token: string) =>
  json(200, { accessToken: token, expiresIn: 900, user: { id: 'u' } });

beforeEach(() => setAccessToken('old-token'));
afterEach(() => {
  vi.unstubAllGlobals();
  setAccessToken(null);
  setAuthLostHandler(null);
});

describe('api: refresh then retry', () => {
  it('on 401 refreshes once and retries with the new token', async () => {
    script({
      '/stock': [json(401, { code: 'UNAUTHORIZED' }), json(200, { ok: 1 })],
      '/auth/refresh': [session('new-token')],
    });
    expect(await api('/stock')).toEqual({ ok: 1 });
    expect(calls.map((c) => [c.url.split('3000')[1] ?? c.url, c.auth])).toEqual([
      ['/stock', 'Bearer old-token'],
      ['/auth/refresh', null],
      ['/stock', 'Bearer new-token'],
    ]);
    expect(getAccessToken()).toBe('new-token');
  });

  it('when the refresh fails it signals auth lost and rejects with the 401', async () => {
    const lost = vi.fn();
    setAuthLostHandler(lost);
    script({
      '/stock': [json(401, { code: 'UNAUTHORIZED', message: 'x' })],
      '/auth/refresh': [json(401, {})],
    });
    await expect(api('/stock')).rejects.toMatchObject({ status: 401 });
    expect(lost).toHaveBeenCalledTimes(1);
    expect(getAccessToken()).toBeNull();
    expect(calls).toHaveLength(2); // no retry
  });

  it('retries only once: a second 401 after a good refresh is returned, not looped', async () => {
    script({ '/stock': [json(401, {}), json(401, {})], '/auth/refresh': [session('new-token')] });
    await expect(api('/stock')).rejects.toBeInstanceOf(ApiError);
    expect(calls.filter((c) => c.url.endsWith('/stock'))).toHaveLength(2);
  });

  it('sends a file again after the refresh, with the same fields', async () => {
    const bodies: unknown[] = [];
    script({ '/auth/refresh': [session('new-token')] });
    const scripted = fetch;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url.endsWith('/auth/refresh')) return scripted(url, init);
      bodies.push(init?.body);
      const auth = (init?.headers as Record<string, string>).Authorization;
      return auth === 'Bearer new-token' ? json(201, { ok: true }) : json(401, {});
    });
    const form = new FormData();
    form.append('code', '541');
    await expect(api('/cartelas', { method: 'POST', form })).resolves.toEqual({ ok: true });
    expect(bodies).toEqual([form, form]);
  });

  it('concurrent 401s share a single refresh call', async () => {
    script({
      '/a': [json(401, {}), json(200, 'a')],
      '/b': [json(401, {}), json(200, 'b')],
      '/auth/refresh': [session('new-token')],
    });
    expect(await Promise.all([api('/a'), api('/b')])).toEqual(['a', 'b']);
    expect(calls.filter((c) => c.url.endsWith('/auth/refresh'))).toHaveLength(1);
  });

  it('never tries to refresh for /auth/* calls (a wrong password is not an expired token)', async () => {
    script({
      '/auth/login': [
        json(401, { code: 'INVALID_CREDENTIALS', message: 'بيانات الدخول غير صحيحة' }),
      ],
    });
    await expect(api('/auth/login', { method: 'POST', json: {} })).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
    expect(calls).toHaveLength(1);
  });

  it('sends cookies, JSON bodies and surfaces the Arabic error', async () => {
    script({ '/x': [json(403, { code: 'FORBIDDEN', message: 'مش مسموح لك تعمل العملية دي' })] });
    await expect(api('/x', { method: 'POST', json: { a: 1 } })).rejects.toMatchObject({
      status: 403,
      message: 'مش مسموح لك تعمل العملية دي',
    });
    expect(vi.mocked(fetch).mock.calls[0][1]).toMatchObject({
      credentials: 'include',
      body: '{"a":1}',
    });
  });
});

describe('refreshSession across tabs (0.1)', () => {
  /** A BroadcastChannel stand-in: jsdom has no real one. All instances of the same name relay to each other, like real tabs. */
  class FakeBroadcastChannel {
    static registry: Record<string, FakeBroadcastChannel[]> = {};
    listeners = new Set<(e: MessageEvent) => void>();
    constructor(public name: string) {
      (FakeBroadcastChannel.registry[name] ??= []).push(this);
    }
    postMessage(data: unknown) {
      for (const ch of FakeBroadcastChannel.registry[this.name] ?? [])
        if (ch !== this)
          queueMicrotask(() => ch.listeners.forEach((l) => l({ data } as unknown as MessageEvent)));
    }
    addEventListener(_type: string, fn: (e: MessageEvent) => void) {
      this.listeners.add(fn);
    }
    removeEventListener(_type: string, fn: (e: MessageEvent) => void) {
      this.listeners.delete(fn);
    }
    close() {}
  }

  /** A navigator.locks stand-in with real `ifAvailable` semantics, shared like a real browser's lock manager. */
  function fakeLockManager() {
    let held = false;
    return {
      request: async (
        _name: string,
        _opts: { ifAvailable?: boolean },
        cb: (lock: { name: string } | null) => Promise<unknown>,
      ) => {
        if (held) return cb(null);
        held = true;
        try {
          return await cb({ name: _name });
        } finally {
          held = false;
        }
      },
    };
  }

  afterEach(() => {
    FakeBroadcastChannel.registry = {};
  });

  it('3 tabs refreshing at once all stay logged in: exactly one calls /auth/refresh', async () => {
    vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel);
    vi.stubGlobal('navigator', { locks: fakeLockManager() });
    let refreshCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (!url.endsWith('/auth/refresh')) throw new Error(`unexpected fetch ${url}`);
        refreshCalls++;
        await new Promise((r) => setTimeout(r, 10));
        return session('new-token');
      }),
    );

    vi.resetModules();
    const tab1 = await import('./api');
    vi.resetModules();
    const tab2 = await import('./api');
    vi.resetModules();
    const tab3 = await import('./api');

    const results = await Promise.all([
      tab1.refreshSession(),
      tab2.refreshSession(),
      tab3.refreshSession(),
    ]);

    expect(refreshCalls).toBe(1);
    expect(results.every((r) => r?.accessToken === 'new-token')).toBe(true);
    expect(tab1.getAccessToken()).toBe('new-token');
    expect(tab2.getAccessToken()).toBe('new-token');
    expect(tab3.getAccessToken()).toBe('new-token');
  });

  it('a tab that is not refreshing takes the new token, but only of its own user', async () => {
    vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel);
    vi.stubGlobal('navigator', { locks: fakeLockManager() });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => session('new-token')),
    );
    const tokenOf = (sub: string) => `h.${btoa(JSON.stringify({ sub }))}.s`;
    const tabs = [];
    for (const token of [tokenOf('u'), tokenOf('u'), tokenOf('someone-else'), null]) {
      vi.resetModules();
      const tab = await import('./api');
      tab.setAccessToken(token);
      tabs.push(tab);
    }
    await tabs[0].refreshSession();
    await new Promise((r) => setTimeout(r, 0));
    expect(tabs.map((t) => t.getAccessToken())).toEqual([
      'new-token',
      'new-token',
      tokenOf('someone-else'),
      null,
    ]);
  });
});

describe('fetchHealth', () => {
  it('returns the body on 200', async () => {
    script({ '/health': [json(200, { status: 'ok', db: 'up', redis: 'up', timestamp: 't' })] });
    expect(await fetchHealth()).toMatchObject({ status: 'ok', db: 'up' });
  });

  it('returns details on 503 so the page can show which dependency is down', async () => {
    script({
      '/health': [
        json(503, {
          code: 'SERVICE_UNAVAILABLE',
          message: 'x',
          details: { status: 'degraded', db: 'down', redis: 'up', timestamp: 't' },
        }),
      ],
    });
    expect(await fetchHealth()).toMatchObject({ db: 'down', redis: 'up' });
  });

  it('rejects with an Arabic ApiError when the API is unreachable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new TypeError('fail'))),
    );
    await expect(fetchHealth()).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
  });
});
