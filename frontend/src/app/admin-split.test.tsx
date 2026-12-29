import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { S } from '../i18n';
import { setAccessToken } from '../lib/api';
import { authStore } from '../lib/auth-store';
import { ADMIN_NAV, OPS_NAV, visibleNav, type NavItem } from '../lib/nav';
import { PERMISSIONS_QUERY_KEY, SCOPES_QUERY_KEY, type MyPermission } from '../lib/permissions';
import { routes } from './router';

const items = (nav: typeof OPS_NAV) => nav.filter((e): e is NavItem => e !== 'sep');
const TECHNICAL = [
  'users.manage',
  'roles.manage',
  'permissions.grant',
  'audit.view',
  'settings.manage',
  'imports.run',
  'warehouses.manage',
  'items.manage',
  'items.edit_location',
  'stock.integrity',
];
/** Every key of the business menu: what the owner role holds. */
const OWNER = [...new Set(items(OPS_NAV).flatMap((i) => i.perms ?? []))];
const ADMIN = [...new Set(items(ADMIN_NAV).flatMap((i) => i.perms ?? []))];
const perms = (keys: string[]): MyPermission[] =>
  keys.map((key) => ({ key, scopes: [{ type: 'ALL' }], viaDelegation: false }));

const me = {
  id: 'u1',
  username: 'owner',
  fullNameAr: 'المالك',
  fullNameEn: 'Owner',
  isSuperAdmin: false,
  mustChangePassword: false,
  preferredLanguage: 'ar',
};

/** What the server answers for the signed-in user's permissions. */
let held: string[] = [];

async function open(path: string, keys: string[]) {
  held = keys;
  setAccessToken('t');
  await authStore.loadUser();
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  qc.setQueryData(PERMISSIONS_QUERY_KEY, perms(keys));
  qc.setQueryData(SCOPES_QUERY_KEY, { factories: [], warehouses: [] });
  render(
    <QueryClientProvider client={qc}>
      <MantineProvider>
        <RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />
      </MantineProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  // An empty system: every list answers with nothing.
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const path = new URL(url).pathname;
      const body =
        path === '/me'
          ? me
          : path === '/me/permissions'
            ? perms(held)
            : path === '/structure/tree'
              ? { factories: [] }
              : /^\/(me|units|categories|colors|currencies|meta|import)/.test(path)
                ? []
                : { items: [], total: 0, page: 1, pageSize: 50 };
      return new Response(JSON.stringify(body), { status: 200 });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setAccessToken(null);
  authStore.clear();
});

describe('the owner and the administration section', () => {
  it('no business menu entry needs a technical key, and every admin entry does', () => {
    for (const key of TECHNICAL) expect(OWNER).not.toContain(key);
    for (const entry of items(ADMIN_NAV))
      expect([entry.key, entry.perms?.every((p) => TECHNICAL.includes(p))]).toEqual([
        entry.key,
        true,
      ]);
    expect(visibleNav(ADMIN_NAV, perms(OWNER))).toEqual([]);
  });

  it('the owner sees no link to the administration; the admin does', async () => {
    await open('/profile', OWNER);
    fireEvent.click(await screen.findByRole('button', { name: S.menu.sales }));
    expect(await screen.findByRole('link', { name: S.fin.nav.prices })).toHaveAttribute(
      'href',
      '/prices',
    );
    expect(screen.queryByRole('link', { name: S.nav.admin })).toBeNull();
    cleanup();
    await open('/profile', ADMIN);
    expect(await screen.findByRole('link', { name: S.nav.admin })).toBeInTheDocument();
  });

  it.each([
    '/admin',
    '/admin/parties',
    '/admin/users/u1/permissions',
    ...items(ADMIN_NAV).map((i) => i.to),
  ])('typing %s shows the owner the "not allowed" page', async (path) => {
    await open(path, OWNER);
    expect(await screen.findByText(S.forbidden.title)).toBeInTheDocument();
  });

  it.each([
    ['/prices', () => S.fin.pages.prices[0]],
    ['/opening-balance', () => S.nav.openingBalance],
    ['/parties', () => S.ds.admin.parties[0]],
  ])('the owner keeps %s', async (path, title) => {
    await open(path, OWNER);
    expect(await screen.findByRole('heading', { name: title() })).toBeInTheDocument();
    expect(screen.queryByText(S.forbidden.title)).toBeNull();
  });
});
