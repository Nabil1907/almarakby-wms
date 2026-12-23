import { useEffect } from 'react';
import { Navigate, RouterProvider, createBrowserRouter } from 'react-router-dom';
import { LoginRoute } from '../routes/login';
import { ChangePasswordRoute } from '../routes/change-password';
import { AdminUsersEntry } from './admin-entry';
import { ForbiddenPage, RequireAnyPerm, RequireAuth, RequirePerm } from './guards';
import { AdminLayout, OperationsLayout } from './layouts';
import { authStore } from '../lib/auth-store';
import { UsersRoute } from '../routes/admin/users';
import { UserPermissionsRoute } from '../routes/admin/user-permissions';
import { RolesRoute } from '../routes/admin/roles';
import { DelegationsRoute } from '../routes/admin/delegations';
import { AuditRoute } from '../routes/admin/audit';
import { DevUiRoute } from '../routes/dev-ui';
import { DashboardRoute } from '../routes/mock/dashboard';
import { CountsRoute, OutworkRoute, PricingRoute } from '../routes/mock/lists';
import { CountNewRoute } from '../routes/mock/forms';
import { ReceiptsRoute } from '../routes/receipts';
import { AdminPartiesRoute } from '../routes/admin/md/parties';
import { ApprovalsRoute } from '../routes/approvals';
import { TransfersRoute } from '../routes/transfers';
import { TransferNewRoute, TransferReceiveRoute } from '../routes/transfer-form';
import { ReceiptFormRoute } from '../routes/receipt-form';
import { StructureRoute } from '../routes/admin/md/structure';
import { AdminItemsRoute } from '../routes/admin/md/items';
import { UnitsRoute } from '../routes/admin/md/units';
import { CurrenciesRoute } from '../routes/admin/md/currencies';
import { SettingsRoute } from '../routes/admin/md/settings';
import { ImportRoute } from '../routes/admin/md/import';
import { ItemsRoute } from '../routes/items';
import { StockRoute } from '../routes/stock';
import { RollsRoute } from '../routes/rolls';
import { MovesRoute } from '../routes/moves';
import { OpeningBalanceRoute } from '../routes/admin/opening-balance';
import { PricesRoute } from '../routes/admin/prices';
import { FinishedReceiptsRoute } from '../routes/finished-receipts';
import { SeriesRoute } from '../routes/series';
import { OrdersRoute } from '../routes/orders';
import { OrderIssueRoute } from '../routes/order-issue';
import { InvoicesRoute } from '../routes/invoices';
import type { ReactNode } from 'react';

/** A mock-data route behind a permission: shown if the user holds ANY of the keys. */
function Guarded({ perms, children }: { perms: string[]; children: ReactNode }) {
  return <RequireAnyPerm perms={perms}>{children}</RequireAnyPerm>;
}

const TRANSFER_PERMS = [
  'transfers.create',
  'transfers.approve',
  'transfers.send',
  'transfers.receive',
  'transfers.decide_diff',
];

const router = createBrowserRouter([
  ...(import.meta.env.DEV ? [{ path: '/dev/ui', element: <DevUiRoute /> }] : []),
  { path: '/login', element: <LoginRoute /> },
  {
    element: <RequireAuth allowPasswordChange />,
    children: [{ path: '/change-password', element: <ChangePasswordRoute /> }],
  },
  {
    element: <RequireAuth />,
    children: [
      {
        path: '/',
        element: <OperationsLayout />,
        children: [
          { index: true, element: <DashboardRoute /> },
          {
            path: 'approvals',
            element: (
              <Guarded
                perms={[
                  'series.reconcile',
                  'transfers.approve',
                  'transfers.decide_diff',
                  'counts.approve',
                  'receipts.decide_shortage',
                ]}
              >
                <ApprovalsRoute />
              </Guarded>
            ),
          },
          {
            path: 'receipts',
            element: (
              <Guarded perms={['receipts.create', 'receipts.confirm', 'receipts.price']}>
                <ReceiptsRoute />
              </Guarded>
            ),
          },
          {
            path: 'receipts/new',
            element: (
              <Guarded perms={['receipts.create']}>
                <ReceiptFormRoute />
              </Guarded>
            ),
          },
          {
            path: 'receipts/:id/edit',
            element: (
              <Guarded perms={['receipts.create']}>
                <ReceiptFormRoute />
              </Guarded>
            ),
          },
          {
            path: 'pricing',
            element: (
              <Guarded perms={['receipts.price']}>
                <PricingRoute />
              </Guarded>
            ),
          },
          {
            path: 'transfers',
            element: (
              <Guarded perms={TRANSFER_PERMS}>
                <TransfersRoute />
              </Guarded>
            ),
          },
          {
            path: 'transfers/new',
            element: (
              <Guarded perms={['transfers.create']}>
                <TransferNewRoute />
              </Guarded>
            ),
          },
          {
            path: 'transfers/:id/receive',
            element: (
              <Guarded perms={['transfers.receive']}>
                <TransferReceiveRoute />
              </Guarded>
            ),
          },
          {
            path: 'counts',
            element: (
              <Guarded perms={['counts.create', 'counts.approve']}>
                <CountsRoute />
              </Guarded>
            ),
          },
          {
            path: 'counts/new',
            element: (
              <Guarded perms={['counts.create']}>
                <CountNewRoute />
              </Guarded>
            ),
          },
          {
            path: 'stock',
            element: (
              <Guarded perms={['stock.view']}>
                <StockRoute />
              </Guarded>
            ),
          },
          {
            path: 'rolls',
            element: (
              <Guarded perms={['rolls.view']}>
                <RollsRoute />
              </Guarded>
            ),
          },
          {
            path: 'moves',
            element: (
              <Guarded perms={['reports.view', 'stock.view']}>
                <MovesRoute />
              </Guarded>
            ),
          },
          {
            path: 'outwork',
            element: (
              <Guarded perms={['outwork.dispatch', 'reports.view']}>
                <OutworkRoute />
              </Guarded>
            ),
          },
          {
            path: 'items',
            element: (
              <Guarded perms={['stock.view']}>
                <ItemsRoute />
              </Guarded>
            ),
          },
          {
            path: 'parties',
            element: (
              <Guarded perms={['parties.manage']}>
                <AdminPartiesRoute />
              </Guarded>
            ),
          },
          {
            path: 'finished/receipts',
            element: (
              <Guarded perms={['finished.receive']}>
                <FinishedReceiptsRoute />
              </Guarded>
            ),
          },
          {
            path: 'series',
            element: (
              <Guarded perms={['series.view', 'series.reconcile', 'series.manage']}>
                <SeriesRoute />
              </Guarded>
            ),
          },
          {
            path: 'orders',
            element: (
              <Guarded perms={['orders.create', 'finished.issue']}>
                <OrdersRoute />
              </Guarded>
            ),
          },
          {
            path: 'orders/:id/issue',
            element: (
              <Guarded perms={['finished.issue']}>
                <OrderIssueRoute />
              </Guarded>
            ),
          },
          {
            path: 'invoices',
            element: (
              <Guarded perms={['sales.invoice', 'invoices.view']}>
                <InvoicesRoute />
              </Guarded>
            ),
          },
        ],
      },
      {
        path: '/admin',
        element: <AdminLayout />,
        children: [
          { index: true, element: <AdminUsersEntry /> },
          {
            path: 'users',
            element: (
              <RequirePerm perm="users.manage">
                <UsersRoute />
              </RequirePerm>
            ),
          },
          {
            path: 'users/:id/permissions',
            element: (
              <RequirePerm perm="permissions.grant">
                <UserPermissionsRoute />
              </RequirePerm>
            ),
          },
          {
            path: 'roles',
            element: (
              <RequirePerm perm="roles.manage">
                <RolesRoute />
              </RequirePerm>
            ),
          },
          {
            path: 'delegations',
            element: (
              <RequirePerm perm="permissions.grant">
                <DelegationsRoute />
              </RequirePerm>
            ),
          },
          {
            path: 'audit',
            element: (
              <RequirePerm perm="audit.view">
                <AuditRoute />
              </RequirePerm>
            ),
          },
          {
            path: 'structure',
            element: (
              <Guarded perms={['warehouses.manage']}>
                <StructureRoute />
              </Guarded>
            ),
          },
          {
            path: 'items',
            element: (
              <Guarded perms={['items.manage']}>
                <AdminItemsRoute />
              </Guarded>
            ),
          },
          {
            path: 'units',
            element: (
              <Guarded perms={['items.manage']}>
                <UnitsRoute />
              </Guarded>
            ),
          },
          {
            path: 'parties',
            element: (
              <Guarded perms={['parties.manage']}>
                <AdminPartiesRoute />
              </Guarded>
            ),
          },
          {
            path: 'currencies',
            element: (
              <Guarded perms={['settings.manage']}>
                <CurrenciesRoute />
              </Guarded>
            ),
          },
          {
            path: 'settings',
            element: (
              <Guarded perms={['settings.manage']}>
                <SettingsRoute />
              </Guarded>
            ),
          },
          {
            path: 'import',
            element: (
              <Guarded perms={['items.manage', 'parties.manage']}>
                <ImportRoute />
              </Guarded>
            ),
          },
          {
            path: 'opening-balance',
            element: (
              <Guarded perms={['stock.opening_balance', 'stock.opening_balance.post']}>
                <OpeningBalanceRoute />
              </Guarded>
            ),
          },
          {
            path: 'prices',
            element: (
              <Guarded perms={['prices.set', 'price_list.view']}>
                <PricesRoute />
              </Guarded>
            ),
          },
          { path: '*', element: <ForbiddenPage /> },
        ],
      },
    ],
  },
  { path: '*', element: <Navigate to="/" replace /> },
]);

let restoreStarted = false;

export function AppRouter() {
  // Once per page load: a language switch remounts this component and must not refresh the session again.
  useEffect(() => {
    if (restoreStarted) return;
    restoreStarted = true;
    void authStore.restore();
  }, []);
  return <RouterProvider router={router} />;
}
