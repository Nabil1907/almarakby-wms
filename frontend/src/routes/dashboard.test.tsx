import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OperationsLayout } from '../app/layouts';
import { applyLang } from '../lib/lang';
import { PERMISSIONS_QUERY_KEY, SCOPES_QUERY_KEY } from '../lib/permissions';
import { ApprovalsRoute } from './approvals';
import { DashboardRoute } from './dashboard';

const task = (type: string, documentId: string, docNo: string) => ({
  type,
  documentId,
  docNo,
  titleAr: `مهمة ${docNo}`,
  titleEn: `Task ${docNo}`,
  factoryId: 'f1',
  since: '2026-12-23T09:00:00Z',
});
const TASKS = [
  task('receipt.confirm', 'a', 'F1-R-26/1'),
  task('transfer.difference', 'b', 'F1-T-26/1'),
  task('approval.transfer', 'c', 'F1-T-26/2'),
];

function show(at: string, keys: string[], tasks = TASKS) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const path = String(url);
      const body = path.endsWith('/me/tasks')
        ? tasks
        : path.includes('/me/')
          ? []
          : { items: [], total: 0, docTypes: [] };
      return new Response(JSON.stringify(body), { status: 200 });
    }),
  );
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(
    PERMISSIONS_QUERY_KEY,
    keys.map((key) => ({ key, scopes: [{ type: 'ALL' }], viaDelegation: false })),
  );
  qc.setQueryData(SCOPES_QUERY_KEY, {
    factories: [{ id: 'f1', nameAr: 'مصنع الوراق', nameEn: 'Warraq' }],
    warehouses: [],
  });
  render(
    <QueryClientProvider client={qc}>
      <MantineProvider>
        <MemoryRouter initialEntries={[at]}>
          <Routes>
            <Route element={<OperationsLayout />}>
              <Route path="/" element={<DashboardRoute />} />
              <Route path="/approvals" element={<ApprovalsRoute />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </MantineProvider>
    </QueryClientProvider>,
  );
}
const nav = () => screen.getByRole('complementary');
const badge = (label: string) =>
  within(within(nav()).getByText(label).closest<HTMLElement>('a, button')!).queryByText(/^\d+$/)
    ?.textContent;
const openSection = (label: string) =>
  fireEvent.click(within(nav()).getByRole('button', { name: new RegExp(label) }));

beforeEach(() => applyLang('ar'));
afterEach(() => vi.unstubAllGlobals());

it('the badges, the card and both lists show the same tasks', async () => {
  show('/', ['receipts.create', 'transfers.create']);
  expect(await screen.findByText('مهمة F1-T-26/2')).toBeInTheDocument();
  expect(screen.getAllByText('مصنع الوراق').length).toBeGreaterThanOrEqual(TASKS.length);
  expect(badge('الموافقات')).toBe('3');
  // A section carries the sum of its pages, and each page inside it its own.
  expect(badge('المشتريات')).toBe('1');
  expect(badge('المخازن')).toBe('2');
  openSection('المشتريات');
  expect(badge('الاستلامات')).toBe('1');
  openSection('المخازن');
  expect(badge('التحويلات')).toBe('2');
  const card = screen.getByText('مستني قرارك').closest('a, button, div')!;
  expect(card.parentElement).toHaveTextContent('3');
});

it('the approvals page lists them too, for a user with no approval permission', async () => {
  show('/approvals', ['receipts.create'], [task('receipt.returned', 'r', 'F1-R-26/9')]);
  expect(await screen.findByText('مهمة F1-R-26/9')).toBeInTheDocument();
  expect(badge('الموافقات')).toBe('1');
});

it('no tasks, no badges; and only the buttons the user may use', async () => {
  show('/', ['orders.create'], []);
  expect(await screen.findByRole('button', { name: 'أوردر جديد' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'استلام جديد' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'تحويل جديد' })).toBeNull();
  expect(screen.queryByText('طلب بيع جديد')).toBeNull();
  expect(badge('الموافقات')).toBeUndefined();
});
