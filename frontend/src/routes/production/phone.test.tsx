import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyLang } from '../../lib/lang';
import { PERMISSIONS_QUERY_KEY, SCOPES_QUERY_KEY } from '../../lib/permissions';
import { OutputRoute } from './output';

const ref = (id: string, nameAr: string) => ({ id, code: id, nameAr, nameEn: nameAr });
const STEP = { ...ref('a', 'تحضير كم'), stageId: 's4', part: 'JACKET', sortOrder: 1 };
const STAGES = [
  { ...ref('s4', 'الصنايعية'), no: 4, lateAfterDays: 6, steps: [{ ...STEP, isActive: true }] },
];
const WORKERS = ['نادر', 'حسن'].map((name, i) => ({
  id: `w${i}`,
  factoryId: 'f1',
  name,
  isActive: true,
}));
const machine = (code: string, worker: { id: string; name: string } | null) => ({
  id: `m${code}`,
  factoryId: 'f1',
  code,
  kind: 'MACHINE',
  stepId: 'a',
  isActive: true,
  step: STEP,
  worker,
});
const sheet = {
  seriesId: 'x',
  itemId: 'i',
  isClosed: false,
  sizes: [
    { itemId: 'z48', size: '48', reached: 10, required: 10 },
    { itemId: 'z50', size: '50', reached: 16, required: 16 },
    { itemId: 'z52', size: '52', reached: 0, required: 0 },
  ],
  rows: [
    {
      workstation: { id: 'm8', code: '8', kind: 'MACHINE', worker: null },
      step: ref('a', 'تحضير كم'),
      stepNo: 1,
      open: true,
      cells: { z48: { qty: 6, before: 0 } },
    },
  ],
  // Another machine made 5 of size 50.
  done: { a: { z48: 6, z50: 5 } },
};
const WEEKLY = {
  week: { from: '2030-01-05', to: '2030-01-11', isCurrent: true },
  models: [
    {
      seriesId: 'x',
      itemId: 'i',
      seriesNo: 'S10',
      here: true,
      colorHex: null,
      model: { code: 'i', base: {}, variantNameAr: 'كحلي', variantNameEn: 'Navy' },
    },
  ],
  sheet,
};

const sent: { method: string; path: string; body: Record<string, unknown> }[] = [];
const json = (data: unknown) =>
  new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });
const ANSWERS: [string, unknown][] = [
  ['/production/stages', STAGES],
  ['/production/workers', WORKERS],
  ['/production/workstations', [machine('9', null), machine('8', WORKERS[0])]],
  ['/production/output/weekly', WEEKLY],
  [
    '/production/output/summary',
    {
      week: WEEKLY.week,
      shares: [
        {
          factoryId: 'f1',
          workstation: { id: 'm8', code: '8', kind: 'MACHINE' },
          step: STEP,
          worker: WORKERS[0],
          qty: 6,
        },
      ],
    },
  ],
];
const matchMedia = window.matchMedia;
beforeEach(() => {
  sent.length = 0;
  applyLang('ar');
  window.matchMedia = ((q: string) => ({
    ...matchMedia(q),
    matches: q.includes('max-width: 600px'),
  })) as typeof window.matchMedia;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^https?:\/\/[^/]+/, '');
      if (init?.method && init.method !== 'GET') {
        sent.push({ method: init.method, path, body: JSON.parse(String(init.body)) });
        return json(init.method === 'POST' ? sheet : {});
      }
      return json(ANSWERS.find(([p]) => path.startsWith(p))?.[1] ?? []);
    }),
  );
});
afterEach(() => {
  window.matchMedia = matchMedia;
  vi.unstubAllGlobals();
});

function show(...keys: string[]) {
  const mine = ['production.view', ...keys].map((key) => ({
    key,
    scopes: [{ type: 'ALL' }],
    viaDelegation: false,
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(PERMISSIONS_QUERY_KEY, mine);
  client.setQueryDefaults(PERMISSIONS_QUERY_KEY, { queryFn: () => mine });
  client.setQueryData(SCOPES_QUERY_KEY, { factories: [ref('f1', 'مصنع ألف')], warehouses: [] });
  render(
    <MantineProvider>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/production/output']}>
          <OutputRoute />
        </MemoryRouter>
      </QueryClientProvider>
    </MantineProvider>,
  );
}
const openMachine = async () => {
  fireEvent.click(await screen.findByRole('button', { name: /مكنة 8/ }));
  const dialog = await screen.findByRole('dialog');
  await within(dialog).findByLabelText(/^48/);
  return within(dialog);
};

describe('PS-25 سجّل إنتاج on a phone', () => {
  it('lists the machines in order with what each made, and two tabs under them', async () => {
    show('production.output');
    await screen.findByRole('button', { name: /مكنة 8/ });
    await waitFor(() =>
      expect(screen.getAllByRole('listitem').map((x) => x.textContent)).toEqual([
        'تحضير كممكنة 8 · نادر6',
        'تحضير كممكنة 9 · مفيش حد0',
      ]),
    );
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByRole('link', { name: 'المراحل' })).toHaveAttribute('href', '/production');
    expect(screen.getByRole('link', { name: 'سجّل إنتاج' })).toHaveClass('active');
  });

  it('saves only the sizes that changed, on the machine as it is', async () => {
    show('production.output');
    const d = await openMachine();
    const box = d.getByLabelText<HTMLInputElement>(/^50/);
    expect(d.getByLabelText<HTMLInputElement>(/^48/).value).toBe('6');
    expect(box.inputMode).toBe('numeric');
    expect(d.queryByLabelText(/^52/)).toBeNull();
    // 16 came, 5 are done on another machine.
    d.getByText('من 11');
    const done = d.getByRole('button', { name: 'تمام' });
    expect(done).toBeDisabled();
    fireEvent.change(box, { target: { value: '12' } });
    expect(done).toBeDisabled();
    fireEvent.change(box, { target: { value: '11' } });
    fireEvent.click(done);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      method: 'POST',
      path: '/production/output',
      body: { workstationId: 'm8', stepId: 'a', lines: [{ itemId: 'z50', qty: 11 }] },
    });
  });

  it('puts the new craftsman on the machine before the count, so it is theirs', async () => {
    show('production.output');
    const d = await openMachine();
    fireEvent.click(d.getByRole('button', { name: 'حسن' }));
    fireEvent.change(d.getByLabelText(/^48/), { target: { value: '8' } });
    fireEvent.click(d.getByRole('button', { name: 'تمام' }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[0]).toMatchObject({
      method: 'PUT',
      path: '/production/workstations/m8/worker',
      body: { workerId: 'w1' },
    });
    expect(sent[1].method).toBe('POST');
  });

  it('is only read by those who may not record', async () => {
    show();
    await screen.findByText('إنتاج كل مكنة الأسبوع ده');
    await screen.findByText(/مكنة 8/);
    expect(screen.queryByRole('button', { name: /مكنة 8/ })).toBeNull();
  });
});
