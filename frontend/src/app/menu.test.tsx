import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { S } from '../i18n';
import { applyLang } from '../lib/lang';
import { ADMIN_NAV, ADMIN_SECTIONS, OPS_NAV, OPS_SECTIONS, type NavItem } from '../lib/nav';
import { PERMISSIONS_QUERY_KEY, SCOPES_QUERY_KEY } from '../lib/permissions';
import { Shell } from './shell';

const keys = (nav: typeof OPS_NAV) =>
  nav.filter((e): e is NavItem => e !== 'sep').map((e) => e.key);
const matchMedia = window.matchMedia;
const screenIs = (what: 'phone' | 'wide') => {
  window.matchMedia = ((q: string) => ({
    ...matchMedia(q),
    matches: q.includes(what === 'phone' ? 'max-width: 600px' : 'min-width: 1280px'),
  })) as typeof window.matchMedia;
};

function show(at: string, held: string[]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(
    PERMISSIONS_QUERY_KEY,
    held.map((key) => ({ key, scopes: [{ type: 'ALL' }], viaDelegation: false })),
  );
  qc.setQueryData(SCOPES_QUERY_KEY, { factories: [], warehouses: [] });
  render(
    <QueryClientProvider client={qc}>
      <MantineProvider>
        <MemoryRouter initialEntries={[at]}>
          <Shell nav={OPS_NAV} sections={OPS_SECTIONS} badges={{ counts: 2, scrap: 1 }} />
        </MemoryRouter>
      </MantineProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  applyLang('ar');
  localStorage.clear();
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise(() => undefined)),
  );
});
afterEach(() => {
  window.matchMedia = matchMedia;
  vi.unstubAllGlobals();
});

it('every page is in exactly one section, or stands by itself', () => {
  expect([...OPS_SECTIONS.flatMap((s) => s.pages), 'dash', 'approvals'].sort()).toEqual(
    keys(OPS_NAV).sort(),
  );
  expect(ADMIN_SECTIONS.flatMap((s) => [...s.pages]).sort()).toEqual(keys(ADMIN_NAV).sort());
});

it('shows only the sections with a page this person may see', () => {
  show('/', ['counts.create']);
  const nav = within(screen.getByRole('complementary'));
  expect(nav.getAllByRole('button').map((b) => b.textContent)).toEqual([`${S.menu.stores}2`]);
  fireEvent.click(nav.getByRole('button', { name: /المخازن/ }));
  expect(nav.getByRole('link', { name: /الجرد/ })).toHaveAttribute('href', '/counts');
  expect(nav.queryByRole('link', { name: 'المخزون' })).toBeNull();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(nav.queryByRole('link', { name: /الجرد/ })).toBeNull();
});

it('keeps the pages of the open section beside the page, until they are put away', () => {
  screenIs('wide');
  show('/counts', ['counts.create', 'stock.view']);
  const nav = within(screen.getByRole('complementary'));
  expect(nav.getByRole('link', { name: /الجرد/ })).toHaveAttribute('aria-current', 'page');
  fireEvent.click(nav.getByRole('button', { name: S.menu.hide }));
  expect(nav.queryByRole('link', { name: /الجرد/ })).toBeNull();
  fireEvent.click(nav.getByRole('button', { name: /المخازن/ }));
  expect(nav.getByRole('link', { name: /الجرد/ })).toBeInTheDocument();
});

it('a phone has a bar at the bottom, and the whole menu behind its last button', () => {
  screenIs('phone');
  show('/', ['counts.create', 'stock.view']);
  expect(screen.queryByRole('complementary')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: S.menu.menu }));
  const menu = within(screen.getByRole('dialog', { name: S.menu.menu }));
  fireEvent.click(menu.getByRole('button', { name: /المخازن/ }));
  expect(menu.getByRole('link', { name: /الجرد/ })).toHaveAttribute('href', '/counts');
});
