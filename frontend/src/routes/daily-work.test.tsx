import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authStore } from '../lib/auth-store';
import { applyLang } from '../lib/lang';
import { notificationRoute } from '../lib/open-doc';
import { PERMISSIONS_QUERY_KEY, SCOPES_QUERY_KEY, type MyPermission } from '../lib/permissions';
import { FinishedReceiptsRoute } from './finished-receipts';
import { ApprovalsRoute } from './approvals';
import { ownerLabel } from '../lib/item-owner';
import { InvoicesRoute } from './invoices';
import { OrdersRoute } from './orders';
import { OrderIssueRoute } from './order-issue';
import { NotificationBell } from '../components/notification-bell';
import { ReceiptsRoute } from './receipts';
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
      if (init?.method === 'POST')
        posted.push({ path, body: JSON.parse(String(init.body ?? 'null')) });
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
  authStore.clear();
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
    server([['/invoices/waiting', 403, refused]]);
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

describe('issuing an order', () => {
  const sizes = ['48', '50', '52'];
  const style = { ...transfer().lines[0].item, code: 'BD-01' };
  const orderOf = (line: object) => ({
    id: 'o1',
    docNo: 'O-26/3',
    status: 'OPEN',
    customer: ref('c1', 'عميل'),
    lines: [
      {
        id: 'ol1',
        itemId: 'i1',
        qtySets: null,
        qtyPiecesBySize: null,
        setsIssued: 0,
        piecesIssued: 0,
        item: style,
        ...line,
      },
    ],
  });
  const stock = (over: object = {}) => ({
    sizes,
    stockBySize: { '48': 2, '50': 10 },
    itemIdBySize: {},
    weights: { '48': 1, '50': 3 },
    setsBuilt: 2,
    totalPieces: 8,
    leftover: {},
    ...over,
  });
  const fin = { ...ref('w1', 'تام'), kind: 'FINISHED' };
  const page = async (line: object, proposal: object) => {
    const posted = server([
      ['/orders/o1', 200, orderOf(line)],
      ['/finished/issues/propose', 201, proposal],
      ['/finished/issues', 201, { id: 'd1' }],
    ]);
    show(<OrderIssueRoute />, ['finished.issue'], '/orders/o1/issue', '/orders/:id/issue', [
      { ...ref('f1', 'الوراق'), warehouses: [fin] },
    ]);
    // The item and the warehouse are filled in, and every size of the grid is there.
    await screen.findByRole('option', { name: 'صوف كحلي' });
    for (const s of sizes) expect(await screen.findByRole('cell', { name: s })).toBeInTheDocument();
    expect(screen.getByDisplayValue('الوراق · تام')).toBeInTheDocument();
    return posted;
  };
  const box = (size: string) => screen.getByLabelText(`الكمية ${size}`);
  const saved = (posted: { path: string; body: unknown }[]) =>
    posted.filter((p) => p.path === '/finished/issues').map((p) => p.body);

  it('by pieces: no more than the stock or the order, and the order is read again after', async () => {
    const posted = await page({ unit: 'PIECES', qtyPiecesBySize: { '48': 1, '50': 5 } }, stock());
    const save = screen.getByText('حفظ');
    expect(save).toBeDisabled();
    expect(box('52')).toBeDisabled();
    fireEvent.change(box('48'), { target: { value: '3' } });
    expect(screen.getByRole('alert')).toHaveTextContent('أكبر من الموجود');
    expect(save).toBeDisabled();
    fireEvent.change(box('48'), { target: { value: '' } });
    fireEvent.change(box('50'), { target: { value: '7' } });
    expect(screen.getByRole('alert')).toHaveTextContent('أكبر من الباقي على الأوردر');
    fireEvent.change(box('50'), { target: { value: '5' } });
    const reads = () =>
      vi.mocked(fetch).mock.calls.filter(([u]) => String(u).endsWith('/orders/o1')).length;
    expect(reads()).toBe(1);
    fireEvent.click(save);
    await waitFor(() =>
      expect(saved(posted)).toEqual([
        {
          factoryId: 'f1',
          warehouseId: 'w1',
          salesOrderId: 'o1',
          lines: [{ salesOrderLineId: 'ol1', itemId: 'i1', sizes: { '50': 5 } }],
        },
      ]),
    );
    await waitFor(() => expect(reads()).toBe(2));
  });

  it('by sets: what is left is proposed, never more sets than that', async () => {
    const posted = await page({ unit: 'SETS', qtySets: 3, setsIssued: 2 }, stock());
    expect(screen.getByText('حفظ')).toBeDisabled();
    fireEvent.click(screen.getByText('اقترح التوزيع'));
    await waitFor(() => expect(box('50')).toHaveValue('3'));
    fireEvent.click(screen.getByText('حفظ'));
    await waitFor(() => expect(saved(posted)).toHaveLength(1));
    expect(saved(posted)[0]).toMatchObject({ lines: [{ sets: 1, sizes: { '48': 1, '50': 3 } }] });
  });

  it('by sets: nothing to save when the stock makes no set', async () => {
    await page({ unit: 'SETS', qtySets: 3 }, stock({ setsBuilt: 0, weights: {} }));
    fireEvent.click(screen.getByText('اقترح التوزيع'));
    expect(await screen.findByRole('alert')).toHaveTextContent('ولا طقم واحد');
    expect(screen.getByText('حفظ')).toBeDisabled();
  });

  it('says so when the warehouse has none of it', async () => {
    await page({ unit: 'SETS', qtySets: 3 }, stock({ stockBySize: { '48': 0, '50': 0 } }));
    expect(screen.getByRole('alert')).toHaveTextContent('مفيش مخزون');
    expect(screen.getByText('اقترح التوزيع')).toBeDisabled();
    expect(screen.getByText('حفظ')).toBeDisabled();
  });
});

it('order and invoice lists speak Arabic, and an invoice shows its customer and issue', async () => {
  server([
    [
      '/orders',
      200,
      {
        items: [
          {
            id: 'o1',
            docNo: 'O-26/3',
            status: 'FULFILLED',
            createdAt: '2026-12-23T09:00:00Z',
            customer: ref('c1', 'أحمد'),
          },
        ],
        total: 1,
      },
    ],
    [
      '/invoices',
      200,
      {
        items: [
          {
            id: 'n1',
            docNo: 'I-26/2',
            status: 'POSTED',
            date: '2026-12-23T09:00:00Z',
            customer: ref('c2', 'محلات النور'),
            issueDocNo: 'F1-D-26/2',
            lines: [],
          },
        ],
        total: 1,
      },
    ],
  ]);
  show(
    <>
      <OrdersRoute />
      <InvoicesRoute />
    </>,
    [],
  );
  expect(await screen.findByText('اتصرف كله')).toBeInTheDocument();
  expect(await screen.findByText('سارية')).toBeInTheDocument();
  expect(screen.getByText('محلات النور')).toBeInTheDocument();
  expect(screen.getByText('F1-D-26/2')).toBeInTheDocument();
  expect(screen.queryByText(/FULFILLED|POSTED/)).toBeNull();
});

it('the transfers list names the factory at both ends', async () => {
  const doc = transfer();
  server([
    [
      '/transfers',
      200,
      [{ ...doc, toWarehouse: { ...doc.toWarehouse, factory: ref('f2', 'شبرا') } }],
    ],
  ]);
  show(<TransfersRoute />, []);
  expect(await screen.findByText('الوراق')).toBeInTheDocument();
  expect(screen.getByText('شبرا')).toBeInTheDocument();
});

it('an incomplete finished-goods receipt says what is missing, and saves nothing', async () => {
  const posted = server([['/series', 200, []]]);
  show(<FinishedReceiptsRoute />, ['finished.receive'], '/', '*', [
    { ...ref('f1', 'الوراق'), code: 'F1', warehouses: [] },
  ]);
  fireEvent.click(await screen.findByRole('button', { name: 'استلام جديد' }));
  fireEvent.click(await screen.findByRole('button', { name: 'حفظ' }));
  expect(screen.getByRole('alert')).toHaveTextContent(
    'لسه ناقص: المصنع، المخزن، السري، الموديل واللون، كمية في مقاس واحد على الأقل',
  );
  // The first one is the page's own filter.
  fireEvent.change(screen.getAllByRole('combobox', { name: 'المصنع' }).at(-1)!, {
    target: { value: 'f1' },
  });
  expect(screen.getByRole('alert')).not.toHaveTextContent('المصنع');
  expect(posted).toEqual([]);
});

it('the bell opens the document the notification is about', async () => {
  const note = (id: string, type: string) => ({
    id,
    type,
    payload: { documentId: `d-${id}`, titleAr: `إشعار ${id}`, titleEn: id },
    readAt: null,
    createdAt: '2026-12-23T10:00:00Z',
  });
  server([
    ['/me/notifications', 200, [note('n1', 'count.recount'), note('n2', 'receipt.returned')]],
  ]);
  function Where() {
    const at = useLocation();
    return <span data-testid="at">{at.pathname + at.search}</span>;
  }
  show(
    <>
      <NotificationBell />
      <Where />
    </>,
    [],
  );
  for (const [title, page] of [
    ['إشعار n1', '/counts?open=d-n1'],
    ['إشعار n2', '/receipts?open=d-n2'],
  ]) {
    fireEvent.click(await screen.findByRole('button', { name: 'الإشعارات' }));
    fireEvent.click(await screen.findByText(title));
    await waitFor(() => expect(screen.getByTestId('at')).toHaveTextContent(page));
  }
});

it('a finished task stays on the bell as done, is not counted, and still opens its document', async () => {
  const note = (id: string, type: string, doneAt: string | null) => ({
    id,
    type,
    payload: { documentId: `d-${id}`, titleAr: `إشعار ${id}`, titleEn: id },
    readAt: doneAt,
    doneAt,
    createdAt: '2026-12-23T10:00:00Z',
  });
  const posted = server([
    [
      '/me/notifications',
      200,
      [note('n1', 'transfer.send', null), note('n2', 'transfer.receive', '2026-12-23T11:00:00Z')],
    ],
  ]);
  show(<NotificationBell />, []);
  const button = await screen.findByRole('button', { name: 'الإشعارات' });
  await waitFor(() => expect(button).toHaveTextContent('1'));
  fireEvent.click(button);
  expect(screen.getAllByText(/تم$/)).toHaveLength(1);
  const done = screen.getByText('إشعار n2').closest('button')!;
  expect(done).toHaveTextContent('✓ تم');
  fireEvent.click(done);
  expect(posted).toEqual([]);
  expect(notificationRoute('finished_issue.invoice', 'd1', true)).toBe('/invoices?open=of:d1');
  expect(notificationRoute('receipt.price', 'd1', true)).toBe('/pricing?tab=priced&open=d1');
});

it('every kind of notification has its page, and all can be marked read at once', async () => {
  expect(
    [
      'approval.transfer',
      'result.scrap',
      'transfer.send',
      'order.issue',
      'finished_issue.invoice',
      'approval.reclassification',
      'receipt.price',
      'something.else',
    ].map((t) => notificationRoute(t, 'd1')),
  ).toEqual([
    '/transfers?open=d1',
    '/scrap?open=d1',
    '/transfers?open=d1',
    '/orders?open=d1',
    '/invoices?tab=waiting&open=new:d1',
    '/fabric/unclassified?tab=papers&open=d1',
    '/pricing?open=d1',
    null,
  ]);
  const posted = server([
    ['/me/notifications/read-all', 200, { read: 1 }],
    [
      '/me/notifications',
      200,
      [
        {
          id: 'n1',
          type: 'transfer.send',
          payload: { documentId: 'd1', titleAr: 'إشعار', titleEn: 'Note' },
          readAt: null,
          createdAt: '2026-12-23T10:00:00Z',
        },
      ],
    ],
  ]);
  show(<NotificationBell />, []);
  fireEvent.click(await screen.findByRole('button', { name: 'الإشعارات' }));
  fireEvent.click(await screen.findByRole('button', { name: 'علّم الكل مقروء' }));
  await waitFor(() => expect(posted).toHaveLength(1));
});

it('a link opens the drawer of its document', async () => {
  server([['/receipts/r1', 403, refused]]);
  show(<ReceiptsRoute />, [], '/receipts?open=r1', '/receipts');
  expect(await screen.findByText(NOT_ALLOWED)).toBeInTheDocument();
});

it('a transfer names who recorded it, not who received it', async () => {
  const doc = transfer({ status: 'APPROVED' });
  server([
    ['/transfers/t1', 200, doc],
    ['/transfers', 200, [doc]],
  ]);
  show(<TransfersRoute />, []);
  fireEvent.click(await screen.findByText('F1-T-26/9'));
  expect(await screen.findByText('سجّلها')).toBeInTheDocument();
  expect(screen.queryByText('استلمه')).toBeNull();
});

it('a transfer is refused only with a reason', async () => {
  const doc = transfer({ status: 'APPROVED' });
  const posted = server([
    ['/transfers/t1', 200, doc],
    [
      '/transfers',
      200,
      [{ ...doc, toWarehouse: { ...doc.toWarehouse, factory: ref('f2', 'شبرا') } }],
    ],
  ]);
  show(<TransfersRoute />, ['transfers.approve']);
  fireEvent.click(await screen.findByText('F1-T-26/9'));
  fireEvent.click(await screen.findByRole('button', { name: 'رفض' }));
  const why = await screen.findByRole('textbox', { name: 'اكتب سبب الرفض' });
  const confirm = () =>
    within(why.closest<HTMLElement>('[role=dialog]')!).getByRole('button', { name: 'رفض' });
  expect(confirm()).toBeDisabled();
  fireEvent.change(why, { target: { value: 'مش محتاجينه' } });
  fireEvent.click(confirm());
  await waitFor(() =>
    expect(posted).toEqual([
      { path: '/transfers/t1/decide', body: { decision: 'REJECTED', reason: 'مش محتاجينه' } },
    ]),
  );
});

it('the approvals page says what needs approval under the current rules', async () => {
  server([
    ['/approvals/rules', 200, { docTypes: ['TRANSFER', 'FABRIC_ISSUE'] }],
    ['/me/tasks', 200, []],
  ]);
  show(<ApprovalsRoute />, []);
  expect(
    await screen.findByText('بيحتاج موافقة دلوقتي: التحويلات، صرف القماش'),
  ).toBeInTheDocument();
});

it('a fabric code says whose fabric it is', () => {
  expect(ownerLabel({ customer: ref('c1', 'أحمد') })).toBe('عميل: أحمد');
  expect(ownerLabel({ customer: null, fabricOrigin: 'TURKISH' })).toBe('مصنع: تركي');
  expect(ownerLabel({ customer: null, fabricOrigin: null })).toBeUndefined();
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
  it('an order carries a note, written with it and shown on it', async () => {
    const posted = server([
      [
        '/me/permissions',
        200,
        [{ key: 'orders.create', scopes: [{ type: 'ALL' }], viaDelegation: false }],
      ],
      ['/orders/o1', 200, { ...order, notes: 'تسليم قبل العيد' }],
      ['/orders', 200, { items: [order], total: 1, page: 1, pageSize: 50 }],
      ['/categories', 200, []],
      ['/customers', 200, { items: [order.customer], total: 1, page: 1, pageSize: 50 }],
    ]);
    await authStore.loadUser();
    show(<OrdersRoute />, ['orders.create']);
    fireEvent.click(await screen.findByText('O-26/7'));
    expect(await screen.findByText('تسليم قبل العيد')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'إغلاق' }));
    fireEvent.click(screen.getByRole('button', { name: 'أوردر جديد' }));
    const form = within(await screen.findByRole('dialog'));
    await form.findByRole('option', { name: 'عميل' });
    fireEvent.change(form.getByLabelText('العميل'), { target: { value: 'c1' } });
    fireEvent.change(screen.getByLabelText(/^ملاحظات/), { target: { value: ' مستعجل ' } });
    fireEvent.click(screen.getByRole('button', { name: 'إضافة' }));
    fireEvent.click(screen.getByRole('button', { name: 'حفظ' }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ path: '/orders', body: { notes: 'مستعجل' } });
  });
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
