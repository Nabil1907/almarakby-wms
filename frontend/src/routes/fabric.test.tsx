import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authStore } from '../lib/auth-store';
import { applyLang } from '../lib/lang';
import { ADMIN_NAV, OPS_NAV, visibleNav, type NavItem } from '../lib/nav';
import { PERMISSIONS_QUERY_KEY, SCOPES_QUERY_KEY, type MyPermission } from '../lib/permissions';
import { moveTypeLabel } from '../lib/stock';
import { taskBadges, taskLink, taskRoute } from '../lib/tasks';
import { CuttingReturnNewRoute } from './cutting-returns';
import { FabricIssueNewRoute, FabricIssuesRoute } from './fabric-issues';
import { FabricOrdersRoute } from './fabric-orders';
import { SeriesRoute } from './series';
import { SupplierReturnNewRoute } from './supplier-returns';
import { UnclassifiedRoute } from './unclassified';

const ref = (id: string, nameAr: string) => ({ id, nameAr, nameEn: nameAr });
const perms = (keys: string[]): MyPermission[] =>
  keys.map((key) => ({ key, scopes: [{ type: 'ALL' }], viaDelegation: false }));
const FACTORY = {
  ...ref('f1', 'الوراق'),
  warehouses: [
    { ...ref('w1', 'مخزن القماش'), kind: 'FABRIC', factoryId: 'f1' },
    { ...ref('w2', 'خامات العملاء'), kind: 'CUSTOMER_MATERIAL', factoryId: 'f1' },
  ],
};
const ITEM = {
  id: 'i1',
  code: 'TW-01',
  variantNameAr: 'كحلي',
  variantNameEn: 'Navy',
  colorHex: null,
  base: {
    nameAr: 'تويل',
    nameEn: 'Twill',
    category: { code: 'FABRIC', trackingMode: 'ROLL' },
    stockUnit: ref('m', 'متر'),
  },
};
const ROLL = {
  id: 'r1',
  code: 'T-000011',
  itemId: 'i1',
  item: {
    ...ref('i1', 'تويل'),
    code: 'TW-01',
    category: { code: 'FABRIC' },
    unit: ref('m', 'متر'),
  },
  warehouseId: 'w1',
  factoryId: 'f1',
  warehouse: ref('w1', 'مخزن القماش'),
  lot: 'L1',
  remainingLength: '50.000',
  isPartial: false,
};
const page = (items: unknown[]) => ({ items, total: items.length, page: 1, pageSize: 50 });
const issue = (over: object = {}) => ({
  id: 'd1',
  docNo: 'F1-FI-26/1',
  status: 'PENDING_APPROVAL',
  fabricIssueKind: 'TO_CUTTING',
  factoryId: 'f1',
  factory: ref('f1', 'الوراق'),
  warehouseId: 'w1',
  warehouse: ref('w1', 'مخزن القماش'),
  createdAt: '2026-12-23T09:00:00Z',
  createdById: 'u1',
  createdBy: { id: 'u1', fullNameAr: 'أمين', fullNameEn: null },
  notes: null,
  customer: null,
  workshop: null,
  series: { id: 's1', no: 7, factory: { ...ref('f1', 'الوراق'), seriesPrefix: 'W' } },
  approvals: [{ id: 'a1', decision: 'PENDING', reason: null }],
  lines: [
    {
      id: 'l1',
      itemId: 'i1',
      item: ITEM,
      qtyActual: null,
      reason: null,
      // Waiting: no length recorded yet, so the whole roll is what will go.
      rolls: [{ id: 'x', actualLength: null, roll: { ...ROLL, originalLength: '50' } }],
    },
  ],
  ...over,
});
const SERIES = {
  id: 's1',
  no: 7,
  displayNo: 'W7',
  factoryId: 'f1',
  factory: ref('f1', 'الوراق'),
  customerId: null,
  customer: null,
  isClosed: false,
  createdAt: '2026-12-23T09:00:00Z',
};
const FLOOR = {
  itemId: 'i1',
  item: ITEM,
  issued: '60.500',
  returned: '0.000',
  consumed: '0.000',
  outstanding: '60.500',
};

function server(routes: [string, unknown][]) {
  const calls: { path: string; body?: unknown }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^https?:\/\/[^/]+/, '');
      calls.push({ path, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
      const hit = routes.find(([p]) => path.startsWith(p));
      return new Response(
        JSON.stringify(hit ? hit[1] : /^\/(series|files)/.test(path) ? [] : page([])),
        { status: 200 },
      );
    }),
  );
  return { calls, posted: (path: string) => calls.find((c) => c.path === path && c.body)?.body };
}
function show(ui: ReactNode, keys: string[], at = '/') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(PERMISSIONS_QUERY_KEY, perms(keys));
  qc.setQueryData(['md', 'tree', 'true'], { factories: [FACTORY] });
  qc.setQueryData(SCOPES_QUERY_KEY, { factories: [FACTORY], warehouses: FACTORY.warehouses });
  return render(
    <QueryClientProvider client={qc}>
      <MantineProvider>
        <MemoryRouter initialEntries={[at]}>
          <Routes>
            <Route path="*" element={ui} />
          </Routes>
        </MemoryRouter>
      </MantineProvider>
    </QueryClientProvider>,
  );
}
const change = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
/** Finds the item in the picker and takes the whole roll. */
async function pickRoll() {
  fireEvent.focus(screen.getByRole('combobox', { name: /ابحث|دوّر|صنف/ }));
  fireEvent.click(await screen.findByText(/تويل/));
  fireEvent.click(await screen.findByRole('button', { name: /T-000011/ }));
}

beforeEach(() => applyLang('ar'));
afterEach(() => {
  authStore.clear();
  vi.unstubAllGlobals();
  applyLang('ar');
});

describe('fabric issues', () => {
  it('part of a roll goes to cutting for the series it was opened from', async () => {
    const api = server([
      ['/series', [SERIES]],
      ['/items', page([ITEM])],
      ['/rolls', page([ROLL])],
      ['/fabric-issues', issue()],
    ]);
    show(<FabricIssueNewRoute />, ['fabric.issue'], '/?kind=TO_CUTTING&seriesId=s1');
    await screen.findByText('W7');
    change('المخزن', 'w1');
    await pickRoll();
    const save = screen.getByRole('button', { name: 'حفظ' });
    change(/T-000011/, '51');
    expect(save).toBeDisabled(); // longer than the roll
    change(/T-000011/, '20.5');
    fireEvent.click(save);
    await waitFor(() =>
      expect(api.posted('/fabric-issues')).toMatchObject({
        kind: 'TO_CUTTING',
        seriesId: 's1',
        factoryId: 'f1',
        warehouseId: 'w1',
        lines: [{ itemId: 'i1', rollId: 'r1', length: '20.5' }],
      }),
    );
  });

  it('asks only for rolls the paper may take, and leaves unclassified ones out', async () => {
    const api = server([
      ['/customers', page([ref('c1', 'عميل')])],
      ['/items', page([ITEM])],
      ['/rolls', page([{ ...ROLL, ownerUnknown: true }])],
    ]);
    show(<FabricIssueNewRoute />, ['fabric.issue'], '/?kind=BACK_TO_CUSTOMER&customerId=c1');
    change('المخزن', 'w2');
    fireEvent.focus(screen.getByRole('combobox', { name: /ابحث|دوّر|صنف/ }));
    fireEvent.click(await screen.findByText(/تويل/));
    await screen.findByText(/مفيش أتواب متاحة/);
    const asked = api.calls.filter((c) => c.path.startsWith('/rolls'));
    expect(asked).toHaveLength(1);
    expect(asked[0].path).toContain('owner=c1');
  });

  it('the approver decides from the drawer; a storekeeper only sees the paper', async () => {
    const api = server([
      ['/fabric-issues/d1', issue()],
      ['/fabric-issues', page([issue()])],
    ]);
    const { unmount } = show(<FabricIssuesRoute />, ['fabric.issue']);
    fireEvent.click(await screen.findByText('F1-FI-26/1'));
    const drawer = await screen.findByRole('dialog', { name: 'F1-FI-26/1' });
    expect(within(drawer).getAllByText('50').length).toBeGreaterThan(0);
    expect(within(drawer).queryByRole('button', { name: /موافق/ })).toBeNull();
    unmount();
    show(<FabricIssuesRoute />, ['fabric.issue', 'fabric.issue.approve']);
    fireEvent.click(await screen.findByText('F1-FI-26/1'));
    fireEvent.click(await screen.findByRole('button', { name: /موافق/ }));
    await waitFor(() =>
      expect(api.posted('/fabric-issues/d1/decide')).toEqual({ decision: 'APPROVED' }),
    );
  });
});

describe('fabric at cutting', () => {
  it('comes back in pieces, never more than went', async () => {
    const api = server([
      ['/series/s1', { ...SERIES, reconciliation: [], fabric: [FLOOR] }],
      ['/series', [SERIES]],
      ['/cutting-returns', issue({ docNo: 'F1-CB-26/1' })],
    ]);
    show(<CuttingReturnNewRoute />, ['fabric.return_from_cutting'], '/?seriesId=s1');
    await screen.findByText(/60\.5/);
    change('المخزن', 'w1');
    const save = screen.getByRole('button', { name: 'حفظ' });
    change('طول الحتة', '61');
    expect(save).toBeDisabled();
    change('طول الحتة', '10');
    fireEvent.click(screen.getByRole('button', { name: '+ حتة' }));
    fireEvent.change(screen.getAllByLabelText('طول الحتة')[1], { target: { value: '5.5' } });
    fireEvent.click(save);
    await waitFor(() =>
      expect(api.posted('/cutting-returns')).toMatchObject({
        seriesId: 's1',
        lines: [{ itemId: 'i1', rolls: [{ actualLength: '10' }, { actualLength: '5.5' }] }],
      }),
    );
  });

  it('the series shows it and writes off the rest in metres', async () => {
    const api = server([
      ['/series/s1', { ...SERIES, reconciliation: [], fabric: [FLOOR] }],
      ['/series', [SERIES]],
    ]);
    show(<SeriesRoute />, ['series.reconcile']);
    fireEvent.click(await screen.findByText('W7'));
    fireEvent.click(await screen.findByRole('button', { name: 'شيله كهالك' }));
    const box = await screen.findByRole('dialog', { name: 'شيله كهالك' });
    fireEvent.click(within(box).getByRole('button', { name: 'شيله كهالك' }));
    await waitFor(() =>
      expect(api.posted('/series/s1/variances')).toEqual({
        itemId: 'i1',
        reason: 'FABRIC_CONSUMED',
        qty: 60.5,
      }),
    );
  });
});

it('a supplier return needs a reason for every item', async () => {
  const api = server([
    ['/suppliers', page([ref('p1', 'مورد')])],
    ['/items', page([ITEM])],
    ['/rolls', page([ROLL])],
    ['/supplier-returns', issue({ docNo: 'F1-SR-26/1' })],
  ]);
  show(<SupplierReturnNewRoute />, ['supplier_returns.create']);
  change('المخزن', 'w1');
  await screen.findByRole('option', { name: 'مورد' });
  fireEvent.change(screen.getByRole('option', { name: 'مورد' }).closest('select')!, {
    target: { value: 'p1' },
  });
  await pickRoll();
  const save = screen.getByRole('button', { name: 'حفظ' });
  expect(save).toBeDisabled();
  change('السبب', 'WRONG_COLOR');
  fireEvent.click(save);
  await waitFor(() =>
    expect(api.posted('/supplier-returns')).toMatchObject({
      supplierId: 'p1',
      lines: [{ rollId: 'r1', length: '50', reason: 'WRONG_COLOR' }],
    }),
  );
});

it('picked unclassified rolls are sent for classification under one right code', async () => {
  const api = server([
    ['/me/permissions', perms(['stock.reclassify'])],
    ['/me/scopes', { factories: [FACTORY], warehouses: FACTORY.warehouses }],
    ['/me', { id: 'u1', username: 'x', fullNameAr: 'أمين' }],
    ['/stock/unclassified', { rolls: 1, totalLength: '50.000' }],
    ['/rolls', page([ROLL])],
    ['/items', page([{ ...ITEM, id: 'i2', code: 'TW-02' }])],
    ['/reclassifications', issue({ docNo: 'F1-K-26/1' })],
  ]);
  await authStore.loadUser(); // the rolls list waits for a signed-in user
  show(<UnclassifiedRoute />, ['stock.reclassify']);
  fireEvent.click(await screen.findByRole('checkbox', { name: 'T-000011' }));
  fireEvent.click(screen.getByRole('button', { name: 'صنّف المختار' }));
  const drawer = await screen.findByRole('dialog');
  fireEvent.focus(within(drawer).getByRole('combobox'));
  fireEvent.click(await within(drawer).findByText('TW-02'));
  fireEvent.click(within(drawer).getByRole('button', { name: 'حفظ' }));
  await waitFor(() =>
    expect(api.posted('/reclassifications')).toMatchObject({
      warehouseId: 'w1',
      lines: [{ fromItemId: 'i1', toItemId: 'i2', rollId: 'r1' }],
    }),
  );
});

it('an order shows what arrived, went to cutting, came back and is left, and opens its series', async () => {
  const order = {
    id: 'o1',
    displayNo: 'W8',
    factoryId: 'f1',
    factory: ref('f1', 'الوراق'),
    customerId: 'c1',
    customer: ref('c1', 'عميل القماش'),
    model: null,
    notes: null,
    status: 'OPEN',
    createdAt: '2026-12-23T09:00:00Z',
  };
  const line = {
    id: 'l1',
    itemId: 'i1',
    item: ITEM,
    supplierColorNo: null,
    expectedMeters: '200',
    received: '180.000',
    issuedToCutting: '100.000',
    returnedFromCutting: '12.500',
    issuedOtherwise: '0.000',
    remaining: '92.500',
    remainingRolls: [{ id: 'r1', code: 'T-000011', remainingLength: '92.500' }],
  };
  const api = server([
    ['/customer-fabric-orders/o1', { ...order, lines: [line] }],
    ['/customer-fabric-orders', page([{ ...order, lines: [line] }])],
    ['/series', []],
  ]);
  show(<FabricOrdersRoute />, ['fabric_orders.manage', 'series.manage']);
  fireEvent.click(await screen.findByText('W8'));
  const drawer = await screen.findByRole('dialog', { name: 'W8' });
  for (const n of ['180', '100', '12.5', '92.5'])
    expect(within(drawer).getByRole('cell', { name: n })).toBeInTheDocument();
  fireEvent.click(within(drawer).getByRole('button', { name: 'افتح سري من الطلبية' }));
  await waitFor(() =>
    expect(api.posted('/series')).toEqual({ factoryId: 'f1', customerFabricOrderId: 'o1' }),
  );
});

describe('menu and tasks', () => {
  const keys = (nav: typeof OPS_NAV, held: string[]) =>
    visibleNav(nav, perms(held))
      .filter((e): e is NavItem => e !== 'sep')
      .map((e) => e.key);

  it('each role gets the fabric screens it can use', () => {
    expect(
      keys(OPS_NAV, ['fabric.issue', 'fabric.return_from_cutting', 'supplier_returns.create']),
    ).toEqual(expect.arrayContaining(['fabricIssues', 'cuttingReturns', 'supplierReturns']));
    const invoicing = keys(OPS_NAV, ['fabric_sales.view']);
    expect(invoicing).toContain('fabricIssues');
    expect(invoicing).not.toContain('cuttingReturns');
    expect(keys(ADMIN_NAV, ['items.manage'])).toContain('designs');
  });

  it('a waiting fabric paper leads to its own list and counts there', () => {
    const task = (type: string) => ({
      type,
      documentId: type,
      docNo: 'x',
      titleAr: '',
      titleEn: '',
      factoryId: 'f1',
      since: '',
    });
    // "Review" opens the paper itself.
    expect(taskLink({ ...task('approval.fabric_issue'), documentId: 'd1' })).toBe(
      '/fabric/issues?open=d1',
    );
    expect(taskLink({ ...task('approval.finished_issue'), documentId: 'd1' })).toBe('/orders');
    expect(taskRoute('approval.fabric_issue')).toMatch(/^\/fabric\/issues/);
    expect(taskRoute('approval.supplier_return')).toMatch(/^\/fabric\/supplier-returns/);
    expect(taskRoute('approval.reclassification')).toMatch(/^\/fabric\/unclassified/);
    expect(
      taskBadges([task('approval.fabric_issue'), task('approval.reclassification')]),
    ).toMatchObject({ approvals: 2, fabricIssues: 1, unclassified: 1 });
  });
});

it('every kind of stock movement has a name people can read', () => {
  for (const t of ['RECLASSIFY_IN', 'RECLASSIFY_OUT', 'ISSUE_TO_WIP', 'RETURN_OUT'])
    expect(moveTypeLabel(t)).not.toBe(t);
});

it('pieces above the plan are explained as "other", never as waste', async () => {
  const row = { itemId: 'i1', item: ITEM, planned: 0, received: 5, unexplained: -5, explained: [] };
  server([
    ['/series/s1', { ...SERIES, reconciliation: [row], fabric: [] }],
    ['/series', [SERIES]],
  ]);
  show(<SeriesRoute />, ['series.reconcile']);
  fireEvent.click(await screen.findByText('W7'));
  fireEvent.click(await screen.findByRole('button', { name: 'سجّل فرق' }));
  expect(within(screen.getByLabelText('السبب')).getAllByRole('option')).toHaveLength(1);
});

it('the pieces wanted of each size are entered on the series, next to what was received', async () => {
  const size = (id: string, n: string) => ({ ...ITEM, id, size: n, parentItemId: 'st' });
  const row = {
    itemId: 's48',
    item: size('s48', '48'),
    planned: 4,
    received: 3,
    unexplained: 1,
    explained: [],
  };
  const api = server([
    [
      '/me/permissions',
      [{ key: 'series.manage', scopes: [{ type: 'ALL' }], viaDelegation: false }],
    ],
    ['/series/s1', { ...SERIES, reconciliation: [row], fabric: [] }],
    ['/series', [SERIES]],
    ['/categories', [{ id: 'cf', code: 'FINISHED' }]],
    [
      '/items',
      page([{ ...ITEM, id: 'st', parentItemId: null }, size('s48', '48'), size('s50', '50')]),
    ],
  ]);
  await authStore.loadUser();
  show(<SeriesRoute />, ['series.manage', 'series.view']);
  fireEvent.click(await screen.findByText('W7'));
  fireEvent.click(await screen.findByRole('button', { name: 'اكتب المخطط' }));
  expect(await screen.findByLabelText('المخطط 48')).toHaveValue('4');
  change('المخطط 50', '6x');
  expect(screen.getByRole('button', { name: /احفظ المخطط/ })).toBeDisabled();
  change('المخطط 50', '6');
  fireEvent.click(screen.getByRole('button', { name: 'احفظ المخطط (10)' }));
  await waitFor(() =>
    expect(api.posted('/series/s1/plan')).toEqual({
      plan: [
        { itemId: 's48', plannedQty: 4 },
        { itemId: 's50', plannedQty: 6 },
      ],
    }),
  );
});

it('the series card can be printed from the series', async () => {
  const api = server([
    ['/series/s1', { ...SERIES, isClosed: true, reconciliation: [], fabric: [] }],
    ['/series', [SERIES]],
  ]);
  vi.stubGlobal('open', vi.fn());
  URL.createObjectURL = vi.fn(() => 'blob:x');
  show(<SeriesRoute />, ['series.view']);
  fireEvent.click(await screen.findByText('W7'));
  fireEvent.click(await screen.findByRole('button', { name: 'اطبع' }));
  await waitFor(() => expect(api.calls.map((c) => c.path)).toContain('/series/s1/pdf'));
});
