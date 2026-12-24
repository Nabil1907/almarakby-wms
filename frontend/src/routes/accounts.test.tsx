import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { applyLang } from '../lib/lang';
import { OPS_NAV, visibleNav } from '../lib/nav';
import { PERMISSIONS_QUERY_KEY } from '../lib/permissions';
import { SupplierAccountsRoute } from './accounts';

vi.mock('../lib/auth-store', async (load) => ({
  ...(await load<object>()),
  useAuth: () => ({ status: 'authenticated' }),
}));

const line = {
  factory: { nameAr: 'الوراق', nameEn: 'Warraq' },
  reference: null,
  note: null,
  method: null,
  currencyCode: 'USD',
  exchangeRate: '50',
};
const STATEMENT = {
  party: { id: 's1', nameAr: 'مورد تركيا', nameEn: 'Turkish' },
  balances: [{ currencyCode: 'USD', charged: '200.00', paid: '50.00', balance: '150.00' }],
  lines: [
    {
      ...line,
      id: 'r1',
      kind: 'RECEIPT',
      at: '2026-12-01T09:00:00Z',
      docNo: 'F1-R-26/1',
      amount: '200.00',
      balance: '200.00',
    },
    {
      ...line,
      id: 'p1',
      kind: 'PAYMENT',
      at: '2026-12-02T00:00:00Z',
      docNo: null,
      method: 'BANK',
      amount: '-50.00',
      balance: '150.00',
    },
    {
      ...line,
      id: 'r2',
      kind: 'RECEIPT',
      at: '2026-12-03T09:00:00Z',
      docNo: 'F1-R-26/2',
      amount: null,
      balance: '150.00',
    },
  ],
  cancelled: [],
};
const CURRENCIES = [
  { code: 'EGP', nameAr: 'جنيه', nameEn: 'Pound', defaultRate: '1' },
  { code: 'USD', nameAr: 'دولار', nameEn: 'Dollar', defaultRate: '51' },
];

function show(keys: string[]) {
  const mine = keys.map((key) => ({ key, scopes: [{ type: 'ALL' }], viaDelegation: false }));
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.method
      ? {}
      : url.includes('/permissions')
        ? mine
        : url.includes('/currencies')
          ? CURRENCIES
          : url.includes('/structure') || url.includes('/tree')
            ? { factories: [{ id: 'f1', nameAr: 'الوراق', nameEn: 'Warraq', warehouses: [] }] }
            : STATEMENT;
    return new Response(JSON.stringify(body), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(PERMISSIONS_QUERY_KEY, mine);
  render(
    <QueryClientProvider client={qc}>
      <MantineProvider>
        <MemoryRouter initialEntries={['/accounts/suppliers?party=s1']}>
          <SupplierAccountsRoute />
        </MemoryRouter>
      </MantineProvider>
    </QueryClientProvider>,
  );
  return () =>
    fetchMock.mock.calls
      .filter(([, init]) => init?.method === 'POST')
      .map(([url, init]) => [url.replace(/^.*\/accounts/, ''), JSON.parse(String(init?.body))]);
}
beforeEach(() => applyLang('ar'));
afterEach(() => vi.unstubAllGlobals());

it('records a payment in the currency that is owed, at the rate, and shows what will be left', async () => {
  const sent = show(['supplier_accounts.view', 'supplier_accounts.pay']);
  fireEvent.click(await screen.findByRole('button', { name: 'سجّل دفعة' }));
  await screen.findByRole('option', { name: 'دولار' });
  const save = screen.getByRole('button', { name: 'احفظ الدفعة' });
  expect(save).toBeDisabled();
  fireEvent.change(screen.getByLabelText('المبلغ'), { target: { value: '100' } });
  expect(screen.getByLabelText('العملة')).toHaveValue('USD');
  expect(screen.getByLabelText(/سعر الصرف يوم الدفع/)).toHaveValue('51');
  expect(save).toBeEnabled();
  fireEvent.click(save);
  await waitFor(() => expect(sent()).toHaveLength(1));
  const [path, body] = sent()[0];
  expect(path).toBe('/suppliers/s1/payments');
  expect(body).toMatchObject({
    factoryId: 'f1',
    kind: 'PAYMENT',
    currencyCode: 'USD',
    amount: '100',
    exchangeRate: '51',
  });
  expect(body.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

it('a payment is cancelled only with a reason; goods without a price say so', async () => {
  const sent = show(['supplier_accounts.view', 'supplier_accounts.pay']);
  expect(await screen.findByText('لسه من غير سعر')).toBeInTheDocument();
  // Only the payment can be cancelled, not the receipts.
  fireEvent.click(screen.getByRole('button', { name: 'إلغاء الدفعة' }));
  const reason = await screen.findByLabelText(/السبب/);
  const confirm = screen.getAllByRole('button', { name: 'إلغاء الدفعة' }).at(-1)!;
  expect(confirm).toBeDisabled();
  fireEvent.change(reason, { target: { value: 'اتسجلت غلط' } });
  fireEvent.click(confirm);
  await waitFor(() =>
    expect(sent()).toEqual([['/suppliers/payments/p1/cancel', { reason: 'اتسجلت غلط' }]]),
  );
});

it('who may only look has no buttons', async () => {
  show(['supplier_accounts.view']);
  await screen.findByText('F1-R-26/1');
  expect(screen.queryByRole('button', { name: /دفعة/ })).toBeNull();
});

it('customer accounts are in the menu only once they are switched on', () => {
  const held = [
    { key: 'customer_accounts.view', scopes: [{ type: 'ALL' as const }], viaDelegation: false },
  ];
  const keys = (on?: boolean) =>
    visibleNav(OPS_NAV, held as never, { customerAccounts: on }).map((e) => e !== 'sep' && e.key);
  expect(keys()).not.toContain('customerAccounts');
  expect(keys(false)).not.toContain('customerAccounts');
  expect(keys(true)).toContain('customerAccounts');
});
