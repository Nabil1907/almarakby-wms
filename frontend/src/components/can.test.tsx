import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, renderHook, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, vi } from 'vitest';
import {
  PERMISSIONS_QUERY_KEY,
  SCOPES_QUERY_KEY,
  allows,
  usePermission,
  type MyPermission,
} from '../lib/permissions';
import { Can } from './can';

const F1 = 'factory-1';
const F2 = 'factory-2';
const perms: MyPermission[] = [
  { key: 'stock.view', scopes: [{ type: 'FACTORY', factoryId: F1 }], viaDelegation: false },
  { key: 'sales.create', scopes: [{ type: 'ALL' }], viaDelegation: false },
  {
    key: 'rolls.view',
    scopes: [{ type: 'WAREHOUSE', factoryId: F2, warehouseId: 'w2a' }],
    viaDelegation: false,
  },
  { key: 'sales.approve', scopes: [{ type: 'FACTORY', factoryId: F1 }], viaDelegation: true },
];
const whFactory = { w1a: F1, w2a: F2, w2b: F2 };

describe('allows (scope matching)', () => {
  it.each([
    ['no scope = any scope', 'stock.view', undefined, true],
    ['empty scope = any scope', 'stock.view', {}, true],
    ['factory grant, same factory', 'stock.view', { factoryId: F1 }, true],
    ['factory grant, other factory', 'stock.view', { factoryId: F2 }, false],
    [
      'factory grant covers its warehouses (factory looked up)',
      'stock.view',
      { warehouseId: 'w1a' },
      true,
    ],
    [
      'factory grant does not cover another factory’s warehouse',
      'stock.view',
      { warehouseId: 'w2a' },
      false,
    ],
    ['ALL covers everything', 'sales.create', { factoryId: F2 }, true],
    ['warehouse grant, that warehouse', 'rolls.view', { warehouseId: 'w2a' }, true],
    ['warehouse grant, sibling warehouse', 'rolls.view', { warehouseId: 'w2b' }, false],
    [
      'warehouse grant is not enough for a factory-level need',
      'rolls.view',
      { factoryId: F2 },
      false,
    ],
    ['key not held', 'users.manage', undefined, false],
  ] as const)('%s', (_name, key, scope, expected) => {
    expect(allows(perms, key, scope, whFactory)).toBe(expected);
  });

  it('is false while permissions are not loaded', () => {
    expect(allows(undefined, 'stock.view')).toBe(false);
  });
});

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(PERMISSIONS_QUERY_KEY, perms);
  client.setQueryData(SCOPES_QUERY_KEY, {
    factories: [],
    warehouses: Object.entries(whFactory).map(([id, factoryId]) => ({
      id,
      code: id,
      nameAr: id,
      factoryId,
    })),
  });
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <MantineProvider>{children}</MantineProvider>
    </QueryClientProvider>
  );
  return { Wrapper, client };
}

describe('usePermission and <Can>', () => {
  afterEach(() => vi.restoreAllMocks());

  // not logged in => the permission queries are disabled and only the seeded data is used
  it('usePermission follows scope matching', () => {
    const { Wrapper } = wrapper();
    const check = (key: string, scope?: Parameters<typeof usePermission>[1]) =>
      renderHook(() => usePermission(key, scope), { wrapper: Wrapper }).result.current;
    expect(check('stock.view', { factoryId: F1 })).toBe(true);
    expect(check('stock.view', { factoryId: F2 })).toBe(false);
    expect(check('stock.view', { warehouseId: 'w1a' })).toBe(true);
    expect(check('sales.approve')).toBe(true);
  });

  it('<Can> shows children only when allowed, else the fallback', () => {
    const { Wrapper } = wrapper();
    render(
      <Wrapper>
        <Can perm="stock.view" scope={{ factoryId: F1 }}>
          <span>visible</span>
        </Can>
        <Can perm="stock.view" scope={{ factoryId: F2 }} fallback={<span>fallback</span>}>
          <span>hidden</span>
        </Can>
        <Can perm="users.manage">
          <span>admin-only</span>
        </Can>
      </Wrapper>,
    );
    expect(screen.getByText('visible')).toBeInTheDocument();
    expect(screen.getByText('fallback')).toBeInTheDocument();
    expect(screen.queryByText('hidden')).not.toBeInTheDocument();
    expect(screen.queryByText('admin-only')).not.toBeInTheDocument();
  });

  it('a permission removed from the server disappears when the query refetches', async () => {
    const { Wrapper, client } = wrapper();
    render(
      <Wrapper>
        <Can perm="sales.create">
          <span>new-sale</span>
        </Can>
      </Wrapper>,
    );
    expect(screen.getByText('new-sale')).toBeInTheDocument();
    // what a window-focus refetch does: the server answer no longer has the key
    client.setQueryData(
      PERMISSIONS_QUERY_KEY,
      perms.filter((p) => p.key !== 'sales.create'),
    );
    await waitFor(() => expect(screen.queryByText('new-sale')).not.toBeInTheDocument());
  });
});
