import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { PERMISSIONS_QUERY_KEY } from '../lib/permissions';
import { ReportsRoute } from './reports';

const LIST = [
  { key: 'stock-value', ar: 'رصيد', en: 'Stock', noteAr: '', noteEn: '', filters: ['factory'] },
  { key: 'losses', ar: 'هالك', en: 'Scrap', noteAr: '', noteEn: '', filters: ['dates', 'search'] },
];
const RESULT = {
  key: 'x',
  columns: [
    { key: 'item', ar: 'الصنف', en: 'Item', type: 'name' },
    { key: 'value', ar: 'القيمة', en: 'Value', type: 'money', total: true },
  ],
  rows: [
    { itemAr: 'زرار', itemEn: 'Button', value: '80.00' },
    { itemAr: 'قماش', itemEn: 'Fabric', value: null },
  ],
  totals: { value: '80.00' },
  truncated: false,
};

function show(at: string, keys: string[]) {
  const asked: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const path = url.replace(/^https?:\/\/[^/]+/, '');
      asked.push(path);
      const body =
        path === '/reports' ? LIST : path.startsWith('/reports/') ? RESULT : { factories: [] };
      return new Response(JSON.stringify(body), { status: 200 });
    }),
  );
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(
    PERMISSIONS_QUERY_KEY,
    keys.map((key) => ({ key, scopes: [{ type: 'ALL' }], viaDelegation: false })),
  );
  render(
    <QueryClientProvider client={qc}>
      <MantineProvider>
        <MemoryRouter initialEntries={[at]}>
          <ReportsRoute />
        </MemoryRouter>
      </MantineProvider>
    </QueryClientProvider>,
  );
  return asked;
}
afterEach(() => vi.unstubAllGlobals());

it('shows the rows, a dash for a value nobody knows, and the total', async () => {
  show('/reports', ['reports.view', 'export.excel']);
  expect(await screen.findByText('زرار')).toBeInTheDocument();
  expect(screen.getByText('قماش').closest('tr')).toHaveTextContent('—');
  expect(screen.getByText('الإجمالي').closest('tr')).toHaveTextContent('80.00');
  expect(screen.getByRole('button', { name: /إكسيل/ })).toBeInTheDocument();
});

it('sends only the filters the chosen report has', async () => {
  const asked = show('/reports?report=stock-value&from=2026-12-01&q=abc', ['reports.view']);
  await screen.findByText('زرار');
  expect(asked).toContain('/reports/stock-value');
  expect(screen.queryByRole('button', { name: /إكسيل/ })).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: 'هالك' }));
  await waitFor(() => expect(asked).toContain('/reports/losses?from=2026-12-01&q=abc'));
});
