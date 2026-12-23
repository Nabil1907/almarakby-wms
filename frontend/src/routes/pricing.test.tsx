import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { stockValue, unpricedNote } from '../components/stock-value';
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
  lines: [line('B1', '144', '1.000'), line('B2', '1', '10.000')],
};

beforeEach(() => applyLang('ar'));
afterEach(() => vi.unstubAllGlobals());

it('every line needs a price; the unit cost is worked out, then confirmed and sent', async () => {
  const fetchMock = vi.fn(
    async (_url: string, init?: RequestInit) =>
      new Response(
        JSON.stringify(init?.method === 'POST' ? receipt : { items: [receipt], total: 1 }),
        { status: 200 },
      ),
  );
  vi.stubGlobal('fetch', fetchMock);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MantineProvider>
        <MemoryRouter>
          <PricingRoute />
        </MemoryRouter>
      </MantineProvider>
    </QueryClientProvider>,
  );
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
