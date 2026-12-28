import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyLang } from '../../lib/lang';
import { OPS_NAV, visibleNav, type NavItem } from '../../lib/nav';
import { PERMISSIONS_QUERY_KEY, SCOPES_QUERY_KEY, type MyPermission } from '../../lib/permissions';
import { MachinesRoute } from './machines';

const ref = (id: string, nameAr: string) => ({ id, code: id, nameAr, nameEn: nameAr });
const all = (...keys: string[]): MyPermission[] =>
  keys.map((key) => ({ key, scopes: [{ type: 'ALL' }], viaDelegation: false }));
const inF1 = (...keys: string[]): MyPermission[] =>
  keys.map((key) => ({
    key,
    scopes: [{ type: 'FACTORY', factoryId: 'f1' }],
    viaDelegation: false,
  }));
const step = (id: string, stageId: string, part: string, sortOrder: number) => ({
  ...ref(id, `خطوة ${id}`),
  stageId,
  part,
  sortOrder,
  isActive: true,
});
const STAGES = [
  { ...ref('s1', 'القص'), no: 1, lateAfterDays: 3, steps: [] },
  {
    ...ref('s4', 'الصنايعية'),
    no: 4,
    lateAfterDays: 6,
    steps: [step('a', 's4', 'JACKET', 1), step('b', 's4', 'JACKET', 2)],
  },
  { ...ref('s6', 'المكواة'), no: 6, lateAfterDays: 2, steps: [step('c', 's6', 'TROUSERS', 1)] },
];
const machine = (id: string, stepId: string, stageId: string, part: string, over = {}) => ({
  id,
  factoryId: 'f1',
  code: id,
  kind: 'MACHINE',
  stepId,
  isActive: true,
  step: step(stepId, stageId, part, 1),
  worker: null,
  ...over,
});
const MACHINES = [
  machine('M1', 'a', 's4', 'JACKET', { worker: { id: 'w1', name: 'صنايعي تجريبي' } }),
  machine('M2', 'c', 's6', 'TROUSERS', { kind: 'IRON' }),
];

const share = (m: string, stepId: string, worker: { id: string; name: string }, qty: number) => ({
  factoryId: 'f1',
  workstation: { id: m, code: m, kind: 'MACHINE' },
  step: stepId === 'c' ? step('c', 's6', 'TROUSERS', 1) : step(stepId, 's4', 'JACKET', 1),
  worker,
  qty,
});
const MADE = {
  week: { from: '2030-01-05', to: '2030-01-11', isCurrent: true },
  shares: [
    share('M1', 'a', { id: 'w1', name: 'صنايعي تجريبي' }, 52),
    share('M1', 'a', { id: 'w2', name: 'صنايعي تاني' }, 48),
    share('M2', 'c', { id: 'w2', name: 'صنايعي تاني' }, 10),
  ],
};

const calls: { method: string; path: string; body: unknown }[] = [];
beforeEach(() => {
  calls.length = 0;
  applyLang('ar');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^https?:\/\/[^/]+/, '');
      const method = init?.method ?? 'GET';
      if (method !== 'GET')
        calls.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const data = path.startsWith('/production/stages')
        ? STAGES
        : path.startsWith('/production/workstations')
          ? MACHINES
          : path.startsWith('/production/workers')
            ? [
                { id: 'w1', factoryId: 'f1', name: 'صنايعي تجريبي', isActive: true },
                { id: 'w2', factoryId: 'f1', name: 'صنايعي تاني', isActive: true },
                { id: 'w9', factoryId: 'f2', name: 'صنايعي بعيد', isActive: true },
              ]
            : path.startsWith('/production/output/summary')
              ? MADE
              : [];
      return new Response(JSON.stringify(data), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

function show(permissions: MyPermission[], url = '/production/machines') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(PERMISSIONS_QUERY_KEY, permissions);
  client.setQueryDefaults(PERMISSIONS_QUERY_KEY, { queryFn: () => permissions });
  const scopes = { factories: [ref('f1', 'مصنع ألف'), ref('f2', 'مصنع باء')], warehouses: [] };
  client.setQueryData(SCOPES_QUERY_KEY, scopes);
  render(
    <MantineProvider>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[url]}>
          <MachinesRoute />
        </MemoryRouter>
      </QueryClientProvider>
    </MantineProvider>,
  );
}

describe('المكن والصنايعية', () => {
  it('PS-26: the menu item needs production.view', () => {
    const keys = (p: MyPermission[]) =>
      visibleNav(OPS_NAV, p)
        .filter((e): e is NavItem => e !== 'sep')
        .map((e) => e.key);
    expect(keys(all('production.view'))).toContain('productionMachines');
    expect(keys(all('series.view'))).not.toContain('productionMachines');
  });

  it('PS-02: a viewer sees the machines of one group, and no setup', async () => {
    show(inF1('production.view'));
    expect(await screen.findByText('مكنة M1')).toBeTruthy();
    expect(screen.getAllByText('صنايعي تجريبي')).toBeTruthy();
    expect(screen.queryByText('مكواة M2')).toBeNull();
    expect(screen.queryByText('غيّر')).toBeNull();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.queryByText('ضيف مكنة')).toBeNull();
    // Only the parts that have steps get a chip; one factory needs no factory column.
    const chips = screen.getAllByRole('button').map((b) => b.textContent);
    expect(chips.filter(Boolean)).toEqual(['صنايعية الجاكت', 'المكواة: بنطلون']);
    expect(screen.queryByText('المصنع')).toBeNull();
    fireEvent.click(screen.getByText('المكواة: بنطلون'));
    expect(await screen.findByText('مكواة M2')).toBeTruthy();
  });

  it('PS-16: the week of each machine, and of each craftsman on all machines', async () => {
    show(all('production.view'));
    expect(await screen.findByText('صنايعي تجريبي 52، صنايعي تاني 48')).toBeTruthy();
    const section = screen.getByText('إنتاج كل صنايعي الأسبوع ده').closest('section')!;
    const rows = within(section).getAllByRole('row').slice(1);
    expect(
      rows.map((r) =>
        within(r)
          .getAllByRole('cell')
          .map((c) => c.textContent),
      ),
    ).toEqual([
      ['صنايعي تاني', '58', 'مكنة M1 (خطوة a) 48، مكنة M2 (خطوة c) 10'],
      ['صنايعي تجريبي', '52', 'مكنة M1 (خطوة a) 52'],
    ]);
  });

  it('PS-12: two taps put another craftsman of the factory on a machine', async () => {
    show(all('production.view', 'production.output'));
    fireEvent.click(await screen.findByText('غيّر'));
    const d = within(await screen.findByRole('dialog'));
    const pick = await d.findByText('صنايعي تاني');
    expect(d.queryByText('صنايعي بعيد')).toBeNull();
    fireEvent.click(pick);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({
      method: 'PUT',
      path: '/production/workstations/M1/worker',
      body: { workerId: 'w2' },
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('PS-02: adding a machine sends its factory, number, kind and step', async () => {
    show(all('production.view', 'production.setup'));
    await screen.findByText('مكنة M1');
    fireEvent.click(screen.getByText('ضيف مكنة'));
    const drawer = within(await screen.findByRole('dialog'));
    const save = drawer.getByText('احفظ') as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(drawer.getByLabelText('المصنع'), { target: { value: 'f2' } });
    fireEvent.change(drawer.getByLabelText(/رقم المكنة/), { target: { value: 't2' } });
    fireEvent.change(drawer.getByLabelText('الخطوة'), { target: { value: 'b' } });
    fireEvent.click(save);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({
      method: 'POST',
      path: '/production/workstations',
      body: { factoryId: 'f2', code: 'T2', kind: 'MACHINE', stepId: 'b' },
    });
  });

  it('PS-01: moving a step sends the whole new order', async () => {
    show(all('production.view', 'production.setup'), '/production/machines?tab=stages');
    fireEvent.click(await screen.findByLabelText('نزّل لتحت: خطوة a'));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({
      method: 'PUT',
      path: '/production/steps/order',
      body: { stageId: 's4', part: 'JACKET', stepIds: ['b', 'a'] },
    });
  });

  it('PS-26: a manager of one factory reads the stages but cannot edit them', async () => {
    show(inF1('production.view', 'production.setup'), '/production/machines?tab=stages');
    expect(await screen.findByText('خطوة a')).toBeTruthy();
    expect(screen.getByText(/واحدة لكل المصانع/)).toBeTruthy();
    expect(screen.queryByText('عدّل المرحلة')).toBeNull();
  });
});
