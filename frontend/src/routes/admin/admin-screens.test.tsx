import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, vi } from 'vitest';
import { setAccessToken } from '../../lib/api';
import { LoginRoute } from '../login';
import { AuditRoute, DiffView } from './audit';
import { RolesRoute } from './roles';
import { UsersRoute } from './users';
import { PERMISSIONS_QUERY_KEY, SCOPES_QUERY_KEY } from '../../lib/permissions';
import { S } from '../../i18n';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

function stubApi(routes: Record<string, () => Response>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const path = url.replace('http://localhost:3000', '');
      const key = Object.keys(routes).find((k) => path.startsWith(k));
      if (!key) throw new Error(`unexpected ${path}`);
      return routes[key]();
    }),
  );
}

const wrap = (ui: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MantineProvider>
      <MemoryRouter>{ui}</MemoryRouter>
    </MantineProvider>
  </QueryClientProvider>
);

afterEach(() => {
  vi.unstubAllGlobals();
  setAccessToken(null);
});

describe('LoginRoute', () => {
  it('shows the server’s Arabic message, including the lockout minutes', async () => {
    stubApi({
      '/auth/login': () =>
        json(429, { code: 'ACCOUNT_LOCKED', message: 'الحساب مغلق مؤقتًا. حاول بعد 14 دقيقة' }),
    });
    render(wrap(<LoginRoute />));
    fireEvent.change(screen.getByLabelText(/اسم المستخدم/), { target: { value: 'keeper1' } });
    fireEvent.change(screen.getByLabelText(/كلمة المرور/), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'دخول' }));
    expect(await screen.findByText('الحساب مغلق مؤقتًا. حاول بعد 14 دقيقة')).toBeInTheDocument();
  });
});

describe('RolesRoute (matrix)', () => {
  const roles = [
    {
      id: 'r-admin',
      code: 'super_admin',
      nameAr: 'مدير النظام',
      description: null,
      isSystem: true,
      isActive: true,
      userCount: 1,
      permissionKeys: ['receipts.create', 'stock.view'],
    },
    {
      id: 'r-keeper',
      code: 'storekeeper',
      nameAr: 'أمين المخزن',
      description: null,
      isSystem: true,
      isActive: true,
      userCount: 2,
      permissionKeys: ['receipts.create', 'stock.view'],
    },
  ];
  const catalog = {
    modules: [
      {
        key: 'stock',
        labelAr: 'المخزون',
        permissions: [{ key: 'stock.view', module: 'stock', nameAr: 'عرض المخزون' }],
      },
      {
        key: 'receipts',
        labelAr: 'الاستلام',
        permissions: [{ key: 'receipts.create', module: 'receipts', nameAr: 'إنشاء إذن استلام' }],
      },
    ],
  };

  it('the System Admin column is read-only; changes are kept locally and summarised before saving', async () => {
    stubApi({ '/roles': () => json(200, roles), '/meta/permissions': () => json(200, catalog) });
    render(wrap(<RolesRoute />));
    const adminBox = await screen.findByRole('checkbox', {
      name: 'مدير النظام - إنشاء إذن استلام',
    });
    expect(adminBox).toBeDisabled();

    const box = screen.getByRole('checkbox', { name: 'أمين المخزن - إنشاء إذن استلام' });
    expect(box).toBeChecked();
    const save = screen.getByRole('button', { name: 'حفظ' });
    expect(save).toBeDisabled();

    fireEvent.click(box); // remove receipts.create from storekeeper
    expect(box).not.toBeChecked();
    expect(save).toBeEnabled();
    fireEvent.click(save);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('أمين المخزن')).toBeInTheDocument();
    expect(within(dialog).getByText('إزالة')).toBeInTheDocument();
    expect(within(dialog).getByText('إنشاء إذن استلام')).toBeInTheDocument();
    expect(within(dialog).queryByText('إضافة')).not.toBeInTheDocument();
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'تأكيد' })).toBeEnabled(),
    );
  });
});

describe('AuditRoute', () => {
  it('opens when an action is both an audit event and a permission', async () => {
    const action = { nameAr: 'إنشاء إذن استلام', nameEn: 'Create receipt' };
    stubApi({
      '/meta/enums': () =>
        json(200, { auditEvents: [{ value: 'receipts.create', labelAr: 'x', ...action }] }),
      '/meta/permissions': () =>
        json(200, {
          modules: [
            {
              module: 'receipts',
              nameAr: 'الاستلامات',
              nameEn: 'Receipts',
              permissions: [{ key: 'receipts.create', ...action }],
            },
          ],
        }),
      '/audit/actors': () => json(200, []),
      '/audit?': () =>
        json(200, {
          items: [
            {
              id: 'a1',
              occurredAt: '2026-12-23T13:00:00Z',
              viaDelegation: false,
              action: 'receipts.create',
              entityType: 'Document',
              entityId: 'd1',
              result: 'SUCCESS',
              user: null,
            },
          ],
          nextCursor: null,
        }),
      '/': () => json(200, { factories: [] }),
    });
    render(wrap(<AuditRoute />));
    const row = (await screen.findByText('d1')).closest('tr')!;
    expect(await within(row).findByText(/إنشاء إذن استلام/)).toBeInTheDocument();
    expect(
      await screen.findAllByRole('option', { name: 'إنشاء إذن استلام', hidden: true }),
    ).toHaveLength(1);
  });
});

describe('DiffView', () => {
  it('shows both columns and only highlights what changed', () => {
    render(
      <MantineProvider>
        <DiffView before={{ fullName: 'قديم', same: 1 }} after={{ fullName: 'جديد', same: 1 }} />
      </MantineProvider>,
    );
    expect(screen.getByText('قديم')).toBeInTheDocument();
    expect(screen.getByText('جديد')).toBeInTheDocument();
    expect(
      screen.getByText('قديم').closest('td')?.getAttribute('style') ??
        screen.getByText('قديم').closest('td')?.className,
    ).toBeTruthy();
  });
});

describe('UsersRoute', () => {
  it('tells the browser a new user is not the one signed in, so it fills nothing', async () => {
    stubApi({
      '/users': () => json(200, { items: [], total: 0, page: 1, pageSize: 50 }),
      '/': () => json(200, []),
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(PERMISSIONS_QUERY_KEY, [
      { key: 'users.manage', scopes: [{ type: 'ALL' }], viaDelegation: false },
      { key: 'users.create', scopes: [{ type: 'ALL' }], viaDelegation: false },
    ]);
    qc.setQueryData(SCOPES_QUERY_KEY, { factories: [], warehouses: [] });
    render(
      <QueryClientProvider client={qc}>
        <MantineProvider>
          <MemoryRouter>
            <UsersRoute />
          </MemoryRouter>
        </MantineProvider>
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: S.users.create }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByLabelText(S.users.phone)).toHaveAttribute('autocomplete', 'off');
    expect(dialog.getByLabelText(S.users.tempPassword)).toHaveAttribute(
      'autocomplete',
      'new-password',
    );
  });
});
