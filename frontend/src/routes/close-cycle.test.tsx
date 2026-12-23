import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { S } from '../i18n';
import { applyLang } from '../lib/lang';
import { PERMISSIONS_QUERY_KEY, SCOPES_QUERY_KEY, type MyPermission } from '../lib/permissions';
import { IntegrityRoute } from './admin/integrity';
import { CountEntryRoute } from './count-entry';
import { CustomerReturnNewRoute } from './customer-return-new';
import { ScrapRoute } from './goods-notes';
import { InvoicesRoute } from './invoices';

const ref = (id: string, nameAr: string) => ({ id, nameAr, nameEn: nameAr });
const perms = (keys: string[]): MyPermission[] =>
  keys.map((key) => ({ key, scopes: [{ type: 'ALL' }], viaDelegation: false }));
const FACTORY = {
  ...ref('f1', 'الوراق'),
  warehouses: [{ ...ref('w1', 'مخزن القماش'), kind: 'FABRIC', factoryId: 'f1', isActive: true }],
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
const page = (items: unknown[]) => ({ items, total: items.length, page: 1, pageSize: 50 });

function server(routes: [string, unknown][]) {
  const calls: { path: string; method: string; body?: Record<string, unknown> }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^https?:\/\/[^/]+/, '');
      calls.push({
        path,
        method: init?.method ?? 'GET',
        ...(typeof init?.body === 'string' ? { body: JSON.parse(init.body) } : {}),
      });
      const hit = routes.find(([p]) => path.startsWith(p));
      return new Response(JSON.stringify(hit ? hit[1] : page([])), { status: 200 });
    }),
  );
  const posted = (path: string) =>
    calls.find((c) => c.path === path && c.method === 'POST' && c.body)?.body;
  return { calls, posted };
}
function show(ui: ReactNode, keys: string[], at = '/', route = '*') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(PERMISSIONS_QUERY_KEY, perms(keys));
  for (const active of ['true', 'all'])
    qc.setQueryData(['md', 'tree', active], { factories: [FACTORY] });
  qc.setQueryData(SCOPES_QUERY_KEY, { factories: [FACTORY], warehouses: FACTORY.warehouses });
  return render(
    <QueryClientProvider client={qc}>
      <MantineProvider>
        <MemoryRouter initialEntries={[at]}>
          <Routes>
            <Route path={route} element={ui} />
          </Routes>
        </MemoryRouter>
      </MantineProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => applyLang('ar'));
afterEach(() => vi.unstubAllGlobals());

describe('count entry', () => {
  const COUNT = {
    id: 'c1',
    docNo: 'F1-C-26/1',
    status: 'DRAFT',
    round: 1,
    factory: ref('f1', 'الوراق'),
    warehouse: ref('w1', 'مخزن القماش'),
    category: null,
    notes: null,
    createdAt: '2026-12-23T09:00:00Z',
    seesSystem: false,
    lines: [
      {
        id: 'l1',
        kind: 'ROLL',
        item: {
          ...ref('i1', 'تويل'),
          code: 'TW-01',
          category: { code: 'FABRIC' },
          unit: ref('m', 'متر'),
        },
        owner: null,
        toCount: true,
        countedQty: null,
        rolls: ['T-000001', 'T-000002'].map((code, i) => ({
          id: `row${i}`,
          rollId: `r${i}`,
          code,
          lot: null,
          weightKg: null,
          location: null,
          toCount: true,
          moved: false,
          found: null,
          measuredLength: null,
        })),
      },
    ],
  };

  it('ticks a scanned roll, writes an unknown one in the notes, and sends both', async () => {
    const api = server([['/counts/c1', COUNT]]);
    show(<CountEntryRoute />, ['counts.create'], '/counts/c1', '/counts/:id');
    const scan = await screen.findByLabelText(S.cyc.count.scan);
    for (const code of ['t-000001', 'T-000099']) {
      fireEvent.change(scan, { target: { value: code } });
      fireEvent.keyDown(scan, { key: 'Enter' });
      fireEvent.submit(scan.closest('form') ?? scan);
    }
    fireEvent.click(screen.getByRole('button', { name: S.cyc.count.saveDraft }));
    await waitFor(() => {
      const put = api.calls.find((c) => c.method === 'PUT');
      expect(put?.path).toBe('/counts/c1/entries');
      expect(put?.body).toMatchObject({
        rolls: [
          { rowId: 'row0', found: true },
          { rowId: 'row1', found: false },
        ],
        notes: expect.stringContaining('T-000099'),
      });
    });
  });
});

describe('customer return', () => {
  it('takes no more than what is left to return, and needs a reason', async () => {
    const issue = { id: 'd1', docNo: 'F1-FI-26/1', type: 'FABRIC_ISSUE', factoryId: 'f1' };
    const head = { ...issue, customer: ref('c1', 'عميل'), createdAt: '2026-12-23T09:00:00Z' };
    const api = server([
      [
        '/customer-returns/sold-issues/d1',
        {
          ...head,
          lines: [
            {
              id: 'l1',
              item: ITEM,
              sold: '20',
              returnable: '15',
              rolls: [{ rollId: 'r1', code: 'T-000011', sold: '20', returnable: '15' }],
            },
          ],
        },
      ],
      ['/customer-returns/sold-issues', [head]],
      ['/customer-returns', { id: 'x', docNo: 'F1-CR-26/1' }],
    ]);
    show(<CustomerReturnNewRoute />, ['customer_returns.create']);
    fireEvent.click(await screen.findByRole('button', { name: /F1-FI-26\/1/ }));
    const length = await screen.findByLabelText(/T-000011/);
    const send = screen.getByRole('button', { name: S.ds.m.sendForApproval });
    fireEvent.change(screen.getByLabelText(S.cyc.ret.to), { target: { value: 'w1' } });
    fireEvent.change(screen.getByLabelText(S.fab.m.reason), { target: { value: 'DEFECT' } });
    fireEvent.change(length, { target: { value: '16' } });
    expect(send).toBeDisabled();
    fireEvent.change(length, { target: { value: '5' } });
    expect(send).toBeEnabled();
    fireEvent.click(send);
    await waitFor(() =>
      expect(api.posted('/customer-returns')).toEqual({
        issueDocumentId: 'd1',
        warehouseId: 'w1',
        lines: [{ sourceLineId: 'l1', sourceRollId: 'r1', length: '5', reason: 'DEFECT' }],
      }),
    );
  });
});

describe('scrap', () => {
  const note = (value: object) => ({
    id: 's1',
    docNo: 'F1-SC-26/1',
    status: 'PENDING_APPROVAL',
    factoryId: 'f1',
    factory: ref('f1', 'الوراق'),
    warehouseId: 'w1',
    warehouse: ref('w1', 'مخزن القماش'),
    createdAt: '2026-12-23T09:00:00Z',
    createdById: 'u1',
    createdBy: { id: 'u1', fullNameAr: 'أمين', fullNameEn: null },
    notes: null,
    approvals: [{ id: 'a1', decision: 'PENDING', reason: null }],
    photos: 0,
    value,
    lines: [{ id: 'l1', itemId: 'i1', item: ITEM, qtyActual: '3', reason: null, rolls: [] }],
  });
  const open = async (value: object, keys: string[]) => {
    server([
      ['/documents/s1/attachments', []],
      ['/scrap/s1', note(value)],
      ['/scrap', page([note(value)])],
    ]);
    show(<ScrapRoute />, keys);
    fireEvent.click(await screen.findByText('F1-SC-26/1'));
    return within(await screen.findByRole('dialog', { name: 'F1-SC-26/1' }));
  };

  it('shows the cost only when the server sends it', async () => {
    const drawer = await open({}, ['scrap.create']);
    expect(drawer.queryByText(S.cyc.ret.costValue)).toBeNull();
    expect(drawer.queryByRole('button', { name: /موافق/ })).toBeNull();
  });
  it('and to who approves', async () => {
    const drawer = await open({ costValueEgp: '450' }, ['scrap.approve']);
    expect(drawer.getByText(S.cyc.ret.costValue)).toBeInTheDocument();
    expect(drawer.getByRole('button', { name: /موافق/ })).toBeInTheDocument();
  });
});

describe('invoice for fabric', () => {
  it('starts from the suggested price and shows the unit it was sold in', async () => {
    const api = server([
      [
        '/invoices/waiting',
        [
          {
            id: 'd1',
            docNo: 'F1-FI-26/1',
            type: 'FABRIC_ISSUE',
            factoryId: 'f1',
            factory: ref('f1', 'الوراق'),
            customer: ref('c1', 'عميل'),
            createdAt: '2026-12-23T09:00:00Z',
          },
        ],
      ],
      [
        '/invoices/draft/d1',
        {
          issueDocumentId: 'd1',
          issueDocNo: 'F1-FI-26/1',
          customerId: 'c1',
          customer: ref('c1', 'عميل'),
          lines: [
            {
              itemId: 'i1',
              nameAr: 'تويل كحلي',
              nameEn: 'Twill Navy',
              code: 'TW-01',
              quantity: '20.5',
              unit: ref('m', 'متر'),
              suggestedPrice: '100',
            },
          ],
        },
      ],
      ['/invoices', { id: 'n1' }],
    ]);
    show(<InvoicesRoute />, ['sales.invoice', 'prices.view'], '/?tab=waiting');
    fireEvent.click(await screen.findByText('F1-FI-26/1'));
    const price = await screen.findByLabelText(/20\.5 متر/);
    expect(price).toHaveValue('100');
    fireEvent.click(screen.getByRole('button', { name: S.common.save }));
    await waitFor(() =>
      expect(api.posted('/invoices')).toEqual({
        issueDocumentId: 'd1',
        lines: [{ itemId: 'i1', unitPrice: '100' }],
      }),
    );
  });
});

describe('stock integrity', () => {
  it('says plainly whether it is clean, and lists what is not', async () => {
    const at = '2026-12-23T09:00:00Z';
    server([['/stock/integrity/check', { checkedAt: at, ok: true, differences: [] }]]);
    const { unmount } = show(<IntegrityRoute />, ['stock.integrity']);
    fireEvent.click(screen.getByRole('button', { name: S.cyc.integrity.run }));
    expect(await screen.findByText(S.cyc.integrity.clean)).toBeInTheDocument();
    unmount();
    const bad = {
      kind: 'ROLL',
      itemId: 'i1',
      warehouseId: 'w1',
      rollCode: 'T-000011',
      stored: '50',
      expected: '45',
    };
    server([['/stock/integrity/check', { checkedAt: at, ok: false, differences: [bad] }]]);
    show(<IntegrityRoute />, ['stock.integrity']);
    fireEvent.click(screen.getByRole('button', { name: S.cyc.integrity.run }));
    expect(await screen.findByText('T-000011')).toBeInTheDocument();
    expect(screen.getByText(S.cyc.integrity.bad('1'))).toBeInTheDocument();
  });
});
