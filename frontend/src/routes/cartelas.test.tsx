import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NewCartela } from '../components/receipt-new-item';
import { measuredOf } from '../components/roll-input-table';
import type { Cartela, CartelaMatches } from '../lib/cartelas';
import { setAccessToken } from '../lib/api';
import { authStore } from '../lib/auth-store';
import { CartelasRoute } from './cartelas';

const item = (id: string, nameAr: string) => ({
  id,
  code: `${id}-01`,
  variantNameAr: 'كحلي',
  variantNameEn: 'Navy',
  colorHex: null,
  isActive: true,
  base: {
    id: `b-${id}`,
    code: 'TW',
    nameAr,
    nameEn: 'Twill',
    categoryId: 'fab',
    category: { code: 'FABRIC', trackingMode: 'ROLL' },
  },
});
const card = (id: string, code: string, nameAr = 'كارتلة') =>
  ({
    id,
    code,
    itemId: `i-${id}`,
    isWaiting: true,
    photoId: null,
    createdAt: '2026-12-29T10:00:00Z',
    createdBy: { id: 'u1', fullNameAr: 'أمين', fullNameEn: 'Keeper' },
    item: item(`i-${id}`, nameAr),
  }) as unknown as Cartela;

let matches: CartelaMatches;
let calls: { path: string; body: unknown }[];
const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
const show = (ui: React.ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );

beforeEach(() => {
  matches = { same: null, similar: [] };
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      if (init?.method === 'POST') calls.push({ path, body: init.body });
      if (path === '/auth/refresh') return json({ accessToken: 't', expiresIn: 900, user: {} });
      if (path === '/me') return json({ id: 'u1', username: 'owner', mustChangePassword: false });
      if (path === '/cartelas/matches') return json(matches);
      if (path === '/cartelas' && init?.method === 'POST') return json(card('new', 'ك 7'));
      if (path === '/cartelas') return json([card('c1', 'ك 55')]);
      if (path.endsWith('/complete')) return json(card('c1', 'ك 55'));
      if (path === '/item-bases')
        return json({ items: [{ ...item('x', 'تويل').base, id: 'tw' }], total: 1 });
      if (path === '/colors') return json([]);
      return json({});
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  setAccessToken(null);
  authStore.clear();
});

describe('a new swatch card on a receipt', () => {
  const start = () => {
    const onPick = vi.fn();
    show(<NewCartela customerId={null} onPick={onPick} onClose={() => undefined} />);
    fireEvent.change(screen.getByLabelText(/كود الكارتلة/), { target: { value: 'ك 7' } });
    fireEvent.click(screen.getByRole('button', { name: 'ضيف' }));
    return onPick;
  };
  const created = () => calls.filter((c) => c.path === '/cartelas');

  it('is added at once when nothing is like it', async () => {
    const onPick = start();
    await waitFor(() => expect(onPick).toHaveBeenCalledWith(card('new', 'ك 7').item));
    expect((created()[0].body as FormData).get('code')).toBe('ك 7');
  });

  it('that looks like another one is only a question: the person uses it or adds a new one', async () => {
    matches = { same: null, similar: [card('old', 'ك 3', 'تويل')] };
    const onPick = start();
    expect(await screen.findByText('تويل كحلي')).toBeInTheDocument();
    expect(created()).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'لا، ضيفها جديدة' }));
    await waitFor(() => expect(created()).toHaveLength(1));
    expect(onPick).toHaveBeenCalledTimes(1);
  });

  it('with a code that is there already can only be used, not added twice', async () => {
    matches = { same: card('old', 'ك 7', 'تويل'), similar: [] };
    const onPick = start();
    fireEvent.click(await screen.findByRole('button', { name: 'استخدمها' }));
    expect(onPick).toHaveBeenCalledWith(matches.same!.item);
    expect(created()).toHaveLength(0);
  });
});

it('the owner opens a waiting card and gives it its real name', async () => {
  await authStore.restore();
  show(<CartelasRoute />);
  fireEvent.click(await screen.findByText('ك 55'));
  const drawer = within(await screen.findByRole('dialog'));
  await drawer.findByRole('option', { name: 'تويل' });
  fireEvent.change(drawer.getByLabelText('الصنف الأساسي'), { target: { value: 'tw' } });
  const [ar, en] = [/بالعربي/, /إنجليزي|English/].map((n) => drawer.getByLabelText(n));
  fireEvent.change(ar, { target: { value: 'رمادي' } });
  fireEvent.change(en, { target: { value: 'Grey' } });
  fireEvent.click(drawer.getByRole('button', { name: 'حفظ' }));
  await waitFor(() => expect(calls.map((c) => c.path)).toContain('/cartelas/c1/complete'));
  expect(JSON.parse(String(calls.at(-1)!.body))).toMatchObject({
    baseId: 'tw',
    variantNameAr: 'رمادي',
    variantNameEn: 'Grey',
  });
});

it('a roll nobody measured is as long as the supplier wrote', () => {
  expect(measuredOf({ lot: '', supplierLength: '50', measured: '' })).toBe('50');
  expect(measuredOf({ lot: '', supplierLength: '50', measured: '48.5' })).toBe('48.5');
});
