import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from '../../app/router';
import { S } from '../../i18n';
import { setAccessToken } from '../../lib/api';
import { authStore } from '../../lib/auth-store';
import { PERMISSIONS_QUERY_KEY, SCOPES_QUERY_KEY } from '../../lib/permissions';
import type { ScanAnswer, StoreAnswer } from '../../lib/production-scan';
import { scanAnswer, scanCard } from '../../lib/production-scan.fixtures';

const read = vi.hoisted(() => ({ text: null as string | null }));
vi.mock('../../lib/qr-reader', () => ({ qrReader: async () => async () => read.text }));

const t = S.prod.scan;
const CODE = '7KQ4M2XD';
const me = {
  id: 'u1',
  username: 'huda',
  fullNameAr: 'هدى',
  fullNameEn: 'Huda',
  isSuperAdmin: false,
  mustChangePassword: false,
  preferredLanguage: 'ar',
};
const huda = { id: 'u1', fullNameAr: 'هدى', fullNameEn: 'Huda' };
const toHuda = [{ stageId: 's3', factoryId: 'f1', user: huda }];

let answer: ScanAnswer | StoreAnswer | number;
let post: () => Response;
let sent: { path: string; body: Record<string, unknown> }[];
let signedIn: boolean;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  read.text = null;
  sent = [];
  signedIn = true;
  post = () => json({ seriesId: 'se1', itemId: 'it1', cards: [] });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url, 'http://localhost').pathname;
      if (path === '/auth/login') {
        signedIn = true;
        return json({ accessToken: 't' });
      }
      if (!signedIn) return json({ code: 'UNAUTHORIZED', messageAr: 'x' }, 401);
      if (init?.method === 'POST') {
        sent.push({ path, body: JSON.parse(String(init.body)) as Record<string, unknown> });
        return post();
      }
      if (path === '/me') return json(me);
      if (path === '/me/permissions') return json(held());
      if (path.startsWith('/production/scan/'))
        return typeof answer === 'number'
          ? json({ code: 'X', messageAr: 'x' }, answer)
          : json(answer);
      if (path.startsWith('/production/cards/')) return json({ moves: [] });
      if (path === '/structure/tree') return json({ factories: [] });
      if (path === '/production/board') return json(scanAnswer({ cards: [] }).board);
      return json(/^\/me/.test(path) ? [] : { items: [], total: 0, page: 1, pageSize: 50 });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setAccessToken(null);
  authStore.clear();
});

const held = () =>
  ['production.view', 'production.move'].map((key) => ({
    key,
    scopes: [{ type: 'ALL' }],
    viaDelegation: false,
  }));

async function open(path = `/c/${CODE}`) {
  if (signedIn) {
    setAccessToken('t');
    await authStore.loadUser();
  } else authStore.clear();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (signedIn) {
    qc.setQueryData(PERMISSIONS_QUERY_KEY, held());
    qc.setQueryData(SCOPES_QUERY_KEY, { factories: [], warehouses: [] });
  }
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <QueryClientProvider client={qc}>
      <MantineProvider>
        <RouterProvider router={router} />
      </MantineProvider>
    </QueryClientProvider>,
  );
  return router;
}
const button = (name: string) => screen.findByRole('button', { name });
const filled = () => document.querySelectorAll('.sc button.primary');

describe('the page of a scanned card', () => {
  it('receives everything with one press, and scanning alone sends nothing', async () => {
    answer = scanAnswer({ myStageIds: ['s3'], supervisors: toHuda });
    await open();
    const take = await button(t.take(S.prod.pcs.JACKET(24), 'الخياطة'));
    expect(sent).toEqual([]);
    expect(filled()).toHaveLength(1);
    fireEvent.click(take);
    await screen.findByText(t.yours(S.prod.pcs.JACKET(24), 'الخياطة'));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      path: '/production/hand-over',
      body: {
        part: 'JACKET',
        fromStageId: 's2',
        toStageId: 's3',
        supervisorId: 'u1',
        lines: [
          { itemId: 'i48', qty: 10 },
          { itemId: 'i50', qty: 14 },
        ],
      },
    });
  });

  it('a smaller count sends only the sizes that came', async () => {
    answer = scanAnswer({ myStageIds: ['s3'], supervisors: toHuda });
    await open();
    fireEvent.click(await button(t.less));
    const boxes = document.querySelectorAll<HTMLInputElement>('.sc-place input');
    expect(boxes).toHaveLength(2);
    fireEvent.change(boxes[0], { target: { value: '0' } });
    fireEvent.change(boxes[1], { target: { value: '9' } });
    fireEvent.click(await button(t.take(S.prod.pcs.JACKET(9), 'الخياطة')));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body.lines).toEqual([{ itemId: 'i50', qty: 9 }]);
  });

  it('without internet it says so, keeps the counts, and repeats the same move', async () => {
    answer = scanAnswer({ myStageIds: ['s3'], supervisors: toHuda });
    const works = post;
    post = () => {
      throw new TypeError('Failed to fetch');
    };
    await open();
    fireEvent.click(await button(t.less));
    fireEvent.change(document.querySelectorAll('.sc-place input')[0], { target: { value: '3' } });
    const label = t.take(S.prod.pcs.JACKET(17), 'الخياطة');
    fireEvent.click(await button(label));
    await screen.findByText(t.offline);
    expect(document.querySelectorAll<HTMLInputElement>('.sc-place input')[0].value).toBe('3');
    post = works;
    await waitFor(async () => expect(await button(label)).toBeEnabled());
    fireEvent.click(await button(label));
    await screen.findByText(t.yours(S.prod.pcs.JACKET(17), 'الخياطة'));
    const ids = new Set(sent.map((s) => s.body.clientRequestId));
    expect(sent.length).toBeGreaterThan(1);
    expect(ids.size).toBe(1);
  });

  it('pieces that just arrived are only confirmed, with no filled button', async () => {
    answer = scanAnswer({
      myStageIds: ['s2'],
      supervisors: toHuda,
      arrivals: {
        c2: {
          id: 'm1',
          kind: 'FORWARD',
          fromStageId: 's1',
          createdBy: { id: 'u8', fullNameAr: 'سامي', fullNameEn: 'Sami' },
          supervisor: huda,
          createdAt: new Date(Date.now() - 60_000).toISOString(),
          canUndo: false,
        },
      },
    });
    await open();
    await screen.findByText(t.arrived('الفرز'));
    expect(filled()).toHaveLength(0);
    fireEvent.click(await button(t.finished(S.prod.move.handTo('الخياطة'))));
    await button(t.give(S.prod.pcs.JACKET(24), 'الخياطة'));
    expect(sent).toEqual([]);
  });

  it('two places with an action each have no filled button', async () => {
    answer = scanAnswer({
      myStageIds: ['s3'],
      cards: [scanCard(2), scanCard(3)],
      supervisors: toHuda,
    });
    await open();
    await button(t.take(S.prod.pcs.JACKET(24), 'الخياطة'));
    expect(document.querySelectorAll('.sc-place')).toHaveLength(2);
    expect(filled()).toHaveLength(0);
  });

  it('an unknown card, one of another factory, and a storekeeper with nothing waiting', async () => {
    answer = 404;
    await open();
    await screen.findByText(t.unknown);
    cleanup();
    answer = 403;
    await open();
    await screen.findByText(t.noRight);
    cleanup();
    answer = { receive: null };
    await open();
    await screen.findByText(t.nothingToReceive);
  });

  it('someone not signed in signs in and comes back to the card', async () => {
    signedIn = false;
    answer = scanAnswer({ myStageIds: ['s3'], supervisors: toHuda });
    const router = await open();
    fireEvent.change(await screen.findByLabelText(S.login.username), { target: { value: 'huda' } });
    fireEvent.change(screen.getByLabelText(S.login.password), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: S.login.submit }));
    await button(t.take(S.prod.pcs.JACKET(24), 'الخياطة'));
    expect(router.state.location.pathname).toBe(`/c/${CODE}`);
  });
});

describe('the camera', () => {
  const stop = vi.fn();
  const camera = (getUserMedia?: () => Promise<unknown>) =>
    vi.stubGlobal(
      'navigator',
      Object.create(navigator, {
        mediaDevices: { value: getUserMedia && { getUserMedia }, configurable: true },
      }),
    );
  beforeEach(() => {
    stop.mockClear();
    answer = scanAnswer({ myStageIds: ['s3'], supervisors: toHuda });
    camera(async () => ({ getTracks: () => [{ stop }] }));
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(640);
    vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(480);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: () => undefined,
    } as never);
  });
  afterEach(() => vi.restoreAllMocks());

  it('opens our page for a code, whatever address it carries, and lets go of the camera', async () => {
    read.text = `https://somewhere-else.example/c/${CODE}`;
    const router = await open('/production/scan');
    await waitFor(() => expect(router.state.location.pathname).toBe(`/c/${CODE}`));
    expect(stop).toHaveBeenCalled();
    expect(sent).toEqual([]);
  });

  it('says that another square code is not a card, and stays', async () => {
    read.text = 'https://somewhere-else.example/menu';
    const router = await open('/production/scan');
    await screen.findByText(t.wrong);
    expect(router.state.location.pathname).toBe('/production/scan');
  });

  it('a refused camera, or none, leaves a way out', async () => {
    camera(() => Promise.reject(new DOMException('no', 'NotAllowedError')));
    await open('/production/scan');
    await screen.findByText(t.problem.denied);
    expect(screen.getByRole('link', { name: t.type })).toHaveAttribute('href', '/production');
    cleanup();
    camera();
    await open('/production/scan');
    await screen.findByText(t.problem.insecure);
  });

  it('is let go when the page is left', async () => {
    const router = await open('/production/scan');
    await screen.findByText(t.aim);
    await waitFor(() => expect(document.querySelector('video')!.srcObject).toBeTruthy());
    expect(stop).not.toHaveBeenCalled();
    await router.navigate('/production');
    await waitFor(() => expect(stop).toHaveBeenCalled());
  });
});
