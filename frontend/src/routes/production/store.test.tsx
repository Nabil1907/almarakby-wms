import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { applyLang } from '../../lib/lang';
import { notificationRoute } from '../../lib/open-doc';
import { PERMISSIONS_QUERY_KEY, SCOPES_QUERY_KEY } from '../../lib/permissions';
import { taskBadges } from '../../lib/tasks';
import { FinishedReceiptsRoute } from '../finished-receipts';

const HANDOVER = {
  id: 'h1',
  seriesId: 'x',
  itemId: 'm',
  seriesNo: 'S10',
  factoryId: 'f1',
  status: 'PENDING',
  warehouse: { id: 'w1', nameAr: 'مخزن أ', nameEn: 'Store A' },
  model: {
    code: 'X',
    base: { nameAr: 'بدلة', nameEn: 'Suit' },
    variantNameAr: 'كحلي',
    variantNameEn: 'Navy',
  },
  parts: ['JACKET', 'TROUSERS'],
  colorHex: null,
  note: null,
  createdAt: '2030-01-02T10:00:00Z',
  createdBy: { id: 'u', fullNameAr: 'مشرف أ', fullNameEn: null },
  closedAt: null,
  closedBy: null,
  receipt: null,
  lines: [
    { itemId: 'z48', size: '48', sent: 4, received: null },
    { itemId: 'z50', size: '50', sent: 6, received: null },
  ],
};
let current = HANDOVER;
const calls: { path: string; body: unknown }[] = [];
const json = (data: unknown) =>
  new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });
beforeEach(() => {
  applyLang('ar');
  calls.length = 0;
  current = HANDOVER;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^https?:\/\/[^/]+/, '');
      if (init?.method === 'POST') {
        calls.push({ path, body: JSON.parse(String(init.body)) });
        return json({ ...HANDOVER, status: 'CONFIRMED', receipt: { id: 'r1', docNo: '1' } });
      }
      if (path === '/production/handovers') return json([current]);
      if (path === '/production/handovers/h1') return json(current);
      if (path.startsWith('/finished/receipts?')) return json({ items: [], total: 0 });
      if (path.startsWith('/finished/receipts/')) return new Promise<Response>(() => undefined);
      return json(path.startsWith('/tree') ? { factories: [] } : []);
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

function show(url = '/finished/receipts') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const mine = [{ key: 'finished.receive', scopes: [{ type: 'ALL' }], viaDelegation: false }];
  client.setQueryData(PERMISSIONS_QUERY_KEY, mine);
  client.setQueryDefaults(PERMISSIONS_QUERY_KEY, { queryFn: () => mine });
  client.setQueryData(SCOPES_QUERY_KEY, { factories: [], warehouses: [] });
  render(
    <MantineProvider>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[url]}>
          <FinishedReceiptsRoute />
        </MemoryRouter>
      </QueryClientProvider>
    </MantineProvider>,
  );
}

it('PS-19: the storekeeper writes what was counted of every size, and is told what is short', async () => {
  show();
  const waiting = within(await screen.findByRole('region', { name: 'بدل جاهزة مستنية استلام' }));
  waiting.getByText(/10 بدلة/);
  fireEvent.click(waiting.getByText('عدّ واستلم'));
  await screen.findByText('مشرف أ سلّم 10 بدلة');
  const d = within(screen.getByRole('dialog'));
  const save = async () => (await d.findByText(/^استلم/)) as HTMLButtonElement;
  const box = (size: RegExp) => d.getByLabelText<HTMLInputElement>(size);
  expect((await save()).disabled).toBe(true);
  expect(box(/^48/).value).toBe('');
  fireEvent.change(box(/^48/), { target: { value: '4' } });
  // A size that was not counted is not zero.
  expect((await save()).disabled).toBe(true);
  fireEvent.change(box(/^50/), { target: { value: '7' } });
  expect((await save()).disabled).toBe(true);
  fireEvent.change(box(/^50/), { target: { value: '5' } });
  d.getByText(/ناقص 1 بدلة/);
  fireEvent.change(d.getByLabelText('رقم الإذن الورقي'), { target: { value: '88' } });
  fireEvent.click(await save());
  await waitFor(() => expect(calls).toHaveLength(1));
  expect(calls[0]).toMatchObject({
    path: '/production/handovers/h1/receive',
    body: {
      paperSerialNo: '88',
      lines: [
        { itemId: 'z48', qty: 4 },
        { itemId: 'z50', qty: 5 },
      ],
    },
  });
});

it('PS-19: the bell opens the count, and one that is over says so', async () => {
  expect(notificationRoute('production.receive', 'h1')).toBe('/finished/receipts?open=count:h1');
  expect(notificationRoute('production.receive', 'h1', true)).toBe('/finished/receipts');
  expect(notificationRoute('production.store_short', 'x_m')).toBe('/production?open=x_m');
  const task = { type: 'production.receive', documentId: 'h1' };
  expect(taskBadges([task] as never)).toMatchObject({ finishedReceipts: 1, dash: 1 });
  current = { ...HANDOVER, status: 'CANCELLED' };
  show('/finished/receipts?open=count:h1');
  await screen.findByText('التسليم ده اتلغى.');
  expect(screen.queryByLabelText(/^48/)).toBeNull();
});
