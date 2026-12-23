import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyLang } from '../lib/lang';
import { PERMISSIONS_QUERY_KEY, SCOPES_QUERY_KEY, type MyPermission } from '../lib/permissions';
import { FinishedReceiptsRoute } from './finished-receipts';
import { InvoicesRoute } from './invoices';
import { OrdersRoute } from './orders';
import { OrderIssueRoute } from './order-issue';
import { SeriesRoute } from './series';
import { TransferNewRoute, TransferReceiveRoute } from './transfer-form';
import { TransfersRoute } from './transfers';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const refused = { code: 'FORBIDDEN', message: 'مش مسموح لك تعمل العملية دي' };
const NOT_ALLOWED = /مش مسموح لك تشوف البيانات دي/;
const NOT_FOUND = 'اللي بتدور عليه مش موجود.';

function show(ui: ReactNode, keys: string[], at = '/', path = '*', tree: unknown[] = []) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const perms: MyPermission[] = keys.map((key) => ({
    key,
    scopes: [{ type: 'ALL' }],
    viaDelegation: false,
  }));
  qc.setQueryData(PERMISSIONS_QUERY_KEY, perms);
  qc.setQueryData(['md', 'tree', 'true'], { factories: tree });
  qc.setQueryData(SCOPES_QUERY_KEY, { factories: [], warehouses: [] });
  return render(
    <QueryClientProvider client={qc}>
      <MantineProvider>
        <MemoryRouter initialEntries={[at]}>
          <Routes>
            <Route path={path} element={ui} />
          </Routes>
        </MemoryRouter>
      </MantineProvider>
    </QueryClientProvider>,
  );
}

/** Answers by path prefix (first match wins); everything else is an empty list. Returns what was posted. */
function server(routes: [string, number, unknown][]) {
  const posted: { path: string; body: unknown }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^https?:\/\/[^/]+/, '');
      if (init?.method === 'POST') posted.push({ path, body: JSON.parse(String(init.body)) });
      const hit = routes.find(([p]) => path.startsWith(p));
      if (hit) return json(hit[1], hit[2]);
      return json(
        200,
        path.startsWith('/structure/tree')
          ? { factories: [] }
          : { items: [], total: 0, page: 1, pageSize: 50 },
      );
    }),
  );
  return posted;
}

const ref = (id: string, nameAr: string) => ({ id, nameAr, nameEn: nameAr });
const transfer = (
  over: { status?: string; received?: string | null; decision?: string | null } = {},
) => ({
  id: 't1',
  type: 'TRANSFER',
  docNo: 'F1-T-26/9',
  status: over.status ?? 'SENT',
  factoryId: 'f1',
  factory: ref('f1', 'الوراق'),
  warehouseId: 'w1',
  warehouse: ref('w1', 'قماش الوراق'),
  toWarehouseId: 'w2',
  toWarehouse: { ...ref('w2', 'قماش شبرا'), factoryId: 'f2' },
  series: null,
  reason: null,
  notes: null,
  createdAt: '2026-12-23T09:00:00Z',
  createdBy: ref('u1', 'أمين'),
  approvals: [],
  lines: [
    {
      id: 'l1',
      lineNo: 1,
      itemId: 'i1',
      qtySent: null,
      qtyReceived: null,
      diffDecision: over.decision ?? null,
      diffResolvedAt: null,
      item: {
        id: 'i1',
        code: 'WL-01',
        variantNameAr: 'كحلي',
        variantNameEn: 'Navy',
        colorHex: null,
        base: {
          nameAr: 'صوف',
          nameEn: 'Wool',
          category: { code: 'FABRIC' },
          stockUnit: ref('m', 'متر'),
        },
      },
      // The roll itself is 46 m by now: "sent" must come from the document, not from the roll.
      rolls: [
        {
          id: 'r1',
          rollId: 'roll1',
          roll: { id: 'roll1', code: 'T-000011', remainingLength: over.received ?? '48' },
          sentLength: '48',
          receivedLength: over.received ?? null,
        },
      ],
    },
  ],
});

beforeEach(() => applyLang('ar'));
afterEach(() => {
  vi.unstubAllGlobals();
  applyLang('ar');
});

describe('a refused or missing record says so', () => {
  it.each([
    [403, NOT_ALLOWED],
    [404, NOT_FOUND],
  ])('order issue page on %i', async (status, text) => {
    server([['/orders/o1', status, refused]]);
    show(<OrderIssueRoute />, ['finished.issue'], '/orders/o1/issue', '/orders/:id/issue');
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it('transfer receive page on 403', async () => {
    server([['/transfers/t1', 403, refused]]);
    show(
      <TransferReceiveRoute />,
      ['transfers.receive'],
      '/transfers/t1/receive',
      '/transfers/:id/receive',
    );
    expect(await screen.findByText(NOT_ALLOWED)).toBeInTheDocument();
  });

  it('lists on 403, instead of "no results"', async () => {
    server([
      ['/series', 403, refused],
      ['/finished/receipts', 403, refused],
    ]);
    show(
      <>
        <SeriesRoute />
        <FinishedReceiptsRoute />
      </>,
      [],
    );
    await waitFor(() => expect(screen.getAllByText(NOT_ALLOWED)).toHaveLength(2));
    expect(screen.queryByText('مفيش نتائج')).toBeNull();
  });

  it('the invoicing queue on 403', async () => {
    server([['/finished/issues', 403, refused]]);
    show(<InvoicesRoute />, ['sales.invoice'], '/?tab=waiting');
    expect(await screen.findByText(NOT_ALLOWED)).toBeInTheDocument();
  });

  it('a drawer on 403, instead of loading for ever', async () => {
    server([
      ['/transfers/t1', 403, refused],
      ['/transfers', 200, [transfer()]],
    ]);
    show(<TransfersRoute />, ['transfers.receive']);
    fireEvent.click(await screen.findByText('F1-T-26/9'));
    expect(await screen.findByText(NOT_ALLOWED)).toBeInTheDocument();
  });
});

it('after an issue the order is read again, so it does not look open any more', async () => {
  const size = { '50': 5 };
  const order = {
    id: 'o1',
    status: 'OPEN',
    customer: ref('c1', 'عميل'),
    lines: [
      {
        id: 'ol1',
        itemId: 'i1',
        unit: 'PIECES',
        qtyPiecesBySize: size,
        piecesIssued: 0,
        item: transfer().lines[0].item,
      },
    ],
  };
  const fin = { ...ref('w1', 'تام'), kind: 'FINISHED' };
  const posted = server([
    ['/orders/o1', 200, order],
    ['/finished/issues', 201, { id: 'd1' }],
  ]);
  show(<OrderIssueRoute />, ['finished.issue'], '/orders/o1/issue', '/orders/:id/issue', [
    { ...ref('f1', 'الوراق'), warehouses: [fin] },
  ]);
  await screen.findByRole('option', { name: 'صوف كحلي' });
  const [factory, store, item] = screen.getAllByRole('combobox');
  fireEvent.change(factory, { target: { value: 'f1' } });
  fireEvent.change(store, { target: { value: 'w1' } });
  fireEvent.change(item, { target: { value: 'ol1' } });
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '5' } });
  const reads = () =>
    vi.mocked(fetch).mock.calls.filter(([u]) => String(u).endsWith('/orders/o1')).length;
  expect(reads()).toBe(1);
  fireEvent.click(screen.getByText('حفظ'));
  await waitFor(() => expect(posted).toHaveLength(1));
  await waitFor(() => expect(reads()).toBe(2));
});

describe('a transfer that arrives short', () => {
  it('receives 46 of 48', async () => {
    const posted = server([['/transfers/t1', 200, transfer()]]);
    show(
      <TransferReceiveRoute />,
      ['transfers.receive'],
      '/transfers/t1/receive',
      '/transfers/:id/receive',
    );
    fireEvent.change(await screen.findByDisplayValue('48'), { target: { value: '46' } });
    fireEvent.click(screen.getByText('تأكيد الاستلام'));
    await waitFor(() =>
      expect(posted[0]).toEqual({
        path: '/transfers/t1/receive',
        body: { rolls: [{ rollId: 'roll1', receivedLength: '46' }], items: [] },
      }),
    );
  });

  const open = async (keys: string[], over: Parameters<typeof transfer>[0]) => {
    const doc = transfer(over);
    const posted = server([
      ['/transfers/t1', 200, doc],
      ['/transfers', 200, [doc]],
    ]);
    show(<TransfersRoute />, keys);
    fireEvent.click(await screen.findByText('F1-T-26/9'));
    await screen.findByText('قرار الفرق');
    return posted;
  };

  it('the owner sees 48, 46 and the missing 2, and records that they are lost', async () => {
    const posted = await open(['transfers.decide_diff'], {
      status: 'RECEIVED_WITH_DIFF',
      received: '46',
    });
    expect(await screen.findByText(/لسه في الطريق/)).toHaveTextContent('2');
    expect(screen.queryByText('رجع للمرسل')).toBeNull();
    fireEvent.click(screen.getByText('فقد'));
    fireEvent.click(await screen.findByRole('button', { name: 'حسم الفرق' }));
    await waitFor(() =>
      expect(posted[0]).toEqual({
        path: '/transfers/t1/resolve',
        body: { lineId: 'l1', decision: 'LOST' },
      }),
    );
  });

  it('the storekeeper is told it waits for the owner', async () => {
    await open(['transfers.receive'], { status: 'RECEIVED_WITH_DIFF', received: '46' });
    expect(screen.getByText('مستني قرار صاحب المصنع')).toBeInTheDocument();
    expect(screen.queryByText('فقد')).toBeNull();
  });

  it('once decided there is nothing left to decide', async () => {
    await open(['transfers.decide_diff', 'transfers.receive'], {
      status: 'RECEIVED',
      received: '46',
      decision: 'LOST',
    });
    expect(screen.getByText('فقد').tagName).not.toBe('BUTTON');
    expect(screen.queryByText(/لسه في الطريق/)).toBeNull();
    expect(screen.queryByText('تأكيد الاستلام')).toBeNull();
  });
});

it('the item suggestions do not use the class of the phone menu button, hidden on wide screens', async () => {
  server([['/items', 200, { items: [transfer().lines[0].item], total: 1 }]]);
  show(<TransferNewRoute />, ['transfers.create']);
  fireEvent.focus(screen.getByRole('combobox', { name: 'دوّر على الصنف بالاسم أو الكود' }));
  expect(await screen.findByRole('listbox')).not.toHaveClass('ds-menu');
});

describe('buttons only for whoever may use them', () => {
  const order = {
    id: 'o1',
    docNo: 'O-26/7',
    status: 'FULFILLED',
    createdAt: '2026-12-23T09:00:00Z',
    customer: ref('c1', 'عميل'),
    lines: [],
    invoices: [],
    issues: [{ id: 'd1', docNo: 'F1-D-26/7', status: 'POSTED', createdAt: '2026-12-23T09:00:00Z' }],
  };
  it.each([
    [['finished.issue'], 0],
    [['finished.issue', 'finished.reverse'], 1],
  ])('reversing an issue: %s', async (keys, count) => {
    server([
      ['/orders/o1', 200, order],
      ['/orders', 200, { items: [order], total: 1, page: 1, pageSize: 50 }],
    ]);
    show(<OrdersRoute />, keys);
    fireEvent.click(await screen.findByText('O-26/7'));
    await screen.findByText('F1-D-26/7');
    expect(screen.queryAllByText('عكس المستند')).toHaveLength(count);
  });

  it.each([
    ['PENDING_APPROVAL', 0],
    ['DRAFT', 0],
    ['APPROVED', 1],
  ])('a storekeeper sending a transfer that is %s', async (status, count) => {
    const doc = transfer({ status });
    server([
      ['/transfers/t1', 200, doc],
      ['/transfers', 200, [doc]],
    ]);
    show(<TransfersRoute />, ['transfers.send']);
    fireEvent.click(await screen.findByText('F1-T-26/9'));
    await screen.findByText('قرار الفرق');
    expect(screen.queryAllByText('إرسال')).toHaveLength(count);
  });
});
