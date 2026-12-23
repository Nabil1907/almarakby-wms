import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { stockValue, unpricedNote } from '../components/stock-value';
import { PERMISSIONS_QUERY_KEY } from '../lib/permissions';
import { applyLang } from '../lib/lang';
import { PricingRoute } from './pricing';

const unit = (nameAr: string) => ({ nameAr, nameEn: nameAr });
const line = (id: string, purchaseFactor: string, qtyPurchaseUnit: string) => ({
  item: {
    id,
    code: id,
    nameAr: `صنف ${id}`,
    nameEn: id,
    variantNameAr: '',
    variantNameEn: '',
    colorHex: null,
    category: { code: 'BUTTON' },
  },
  qty: '144.000',
  qtyPurchaseUnit,
  stockUnit: unit('قطعة'),
  purchaseUnit: unit('جروسة'),
  purchaseFactor,
  unitPricePurchaseUnit: null,
  unitCostEgp: null,
});
const receipt = {
  id: 'r1',
  docNo: 'F1-R-26/7',
  factoryId: 'f1',
  factory: unit('مصنع الوراق'),
  warehouse: unit('مخزن'),
  supplier: unit('مورد'),
  supplierInvoiceNo: 'INV-1',
  createdAt: '2026-12-23T09:00:00Z',
  pricedAt: null,
  currencyCode: 'EGP',
  exchangeRate: null,
  landed: null,
  lines: [line('B1', '144', '1.000'), line('B2', '1', '10.000')],
};

beforeEach(() => applyLang('ar'));
afterEach(() => vi.unstubAllGlobals());

const RATES = [
  { code: 'EGP', nameAr: 'جنيه', nameEn: 'Pound', exchangeRate: '1' },
  { code: 'USD', nameAr: 'دولار', nameEn: 'Dollar', exchangeRate: '48.5' },
];
function open(keys: string[]) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const body =
      init?.method === 'POST'
        ? receipt
        : url.endsWith('/rates')
          ? RATES
          : { items: [receipt], total: 1 };
    return new Response(JSON.stringify(body), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  const qc = new QueryClient();
  qc.setQueryData(
    PERMISSIONS_QUERY_KEY,
    keys.map((key) => ({ key, scopes: [{ type: 'ALL' }], viaDelegation: false })),
  );
  render(
    <QueryClientProvider client={qc}>
      <MantineProvider>
        <MemoryRouter>
          <PricingRoute />
        </MemoryRouter>
      </MantineProvider>
    </QueryClientProvider>,
  );
  return fetchMock;
}

it('a dollar invoice takes the rate of the day, and shipping goes into the unit cost', async () => {
  const fetchMock = open(['receipts.price', 'receipts.landed_cost']);
  fireEvent.click(await screen.findByText('F1-R-26/7'));
  await screen.findByRole('option', { name: 'دولار' });
  fireEvent.change(screen.getByLabelText('عملة الفاتورة'), { target: { value: 'USD' } });
  expect(screen.getByLabelText(/سعر الصرف/)).toHaveValue('48.5');
  fireEvent.change(screen.getByLabelText(/سعر الصرف/), { target: { value: '50' } });
  const [gross, single] = screen.getAllByRole('textbox', { name: /سعر الشراء/ });
  fireEvent.change(gross, { target: { value: '14.4' } });
  fireEvent.change(single, { target: { value: '10' } });
  // 14.4 USD a gross is 5 EGP a button, and 720 + 72,000 of goods carry a tenth more.
  expect(screen.getByText('5.00')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText(/الشحن/), { target: { value: '7000' } });
  fireEvent.change(screen.getByLabelText(/الجمارك/), { target: { value: '272' } });
  expect(screen.getByText('5.50')).toBeInTheDocument();
  expect(screen.getByText('550.00')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'احفظ التسعير' }));
  const question = await screen.findByText(/هيتسجّل تسعير/);
  const dialog = question.closest<HTMLElement>('[role="dialog"], section')!;
  fireEvent.click(within(dialog).getByRole('button', { name: 'احفظ التسعير' }));
  await waitFor(() => {
    const sent = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(JSON.parse(String(sent?.[1]?.body))).toMatchObject({
      currencyCode: 'USD',
      exchangeRate: '50',
      landed: { shippingEgp: '7000', customsEgp: '272', method: 'BY_VALUE' },
    });
  });
});

it('every line needs a price; the unit cost is worked out, then confirmed and sent', async () => {
  const fetchMock = open([]);
  fireEvent.click(await screen.findByText('F1-R-26/7'));
  const [gross, single] = await screen.findAllByRole('textbox', { name: /سعر الشراء/ });
  const save = screen.getByRole('button', { name: 'احفظ التسعير' });
  fireEvent.change(gross, { target: { value: '288' } });
  expect(screen.getByText('2.00')).toBeInTheDocument();
  expect(save).toBeDisabled();
  fireEvent.change(single, { target: { value: '5.5' } });
  expect(save).toBeEnabled();
  fireEvent.click(save);
  const question = await screen.findByText(/هيتسجّل تسعير F1-R-26\/7/);
  const dialog = question.closest<HTMLElement>('[role="dialog"], section')!;
  fireEvent.click(within(dialog).getByRole('button', { name: 'احفظ التسعير' }));
  await waitFor(() => {
    const sent = fetchMock.mock.calls.find(([url]) => url.endsWith('/pricing/receipts/r1'));
    expect(JSON.parse(String(sent?.[1]?.body))).toEqual({
      currencyCode: 'EGP',
      lines: [
        { itemId: 'B1', unitPricePurchaseUnit: '288' },
        { itemId: 'B2', unitPricePurchaseUnit: '5.5' },
      ],
    });
  });
});

it('stock without a cost is never shown as worth zero', () => {
  expect(stockValue('0.00', false)).toBe('—');
  expect(stockValue('0.00', true)).toBe('0 ج');
  expect(stockValue('50.00', false)).toBe('50 ج');
  expect(unpricedNote(3)).toBe('فيه 3 صنف لسه من غير تكلفة');
  expect(unpricedNote(0)).toBeUndefined();
});
