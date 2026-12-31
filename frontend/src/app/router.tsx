import { useEffect } from 'react';
import { Navigate, RouterProvider, createBrowserRouter, type RouteObject } from 'react-router-dom';
import { HomeRoute } from '../routes/home';
import { LoginRoute } from '../routes/login';
import { ProfileRoute } from '../routes/profile';
import { ChangePasswordRoute } from '../routes/change-password';
import { AdminUsersEntry } from './admin-entry';
import { ForbiddenPage, RequireAnyPerm, RequireAuth, RequirePerm } from './guards';
import { AdminLayout, OperationsLayout } from './layouts';
import { authStore } from '../lib/auth-store';
import { SITE } from '../lib/site';
import { UsersRoute } from '../routes/admin/users';
import { UserPermissionsRoute } from '../routes/admin/user-permissions';
import { RolesRoute } from '../routes/admin/roles';
import { DelegationsRoute } from '../routes/admin/delegations';
import { AuditRoute } from '../routes/admin/audit';
import { DashboardRoute } from '../routes/dashboard';
import { PricingRoute } from '../routes/pricing';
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
import { CustomerAccountsRoute, SupplierAccountsRoute } from '../routes/accounts';
import { ReportsRoute } from '../routes/reports';
import { OpeningBalanceRoute } from '../routes/opening-balance';
import { PricesRoute } from '../routes/prices';
import { FabricOrderNewRoute, FabricOrdersRoute } from '../routes/fabric-orders';
import { FabricIssueNewRoute, FabricIssuesRoute } from '../routes/fabric-issues';
import { CuttingReturnNewRoute, CuttingReturnsRoute } from '../routes/cutting-returns';
import { SupplierReturnNewRoute, SupplierReturnsRoute } from '../routes/supplier-returns';
import { OutsideMakersRoute } from '../routes/outside-makers';
import { CartelasRoute } from '../routes/cartelas';
import { UnclassifiedRoute } from '../routes/unclassified';
import { DesignsRoute } from '../routes/admin/designs';
import { FinishedReceiptsRoute } from '../routes/finished-receipts';
import { BoardRoute } from '../routes/production/board';
import { OutputRoute } from '../routes/production/output';
import { ScanCameraRoute } from '../routes/production/scan-camera';
import { ScanPageRoute } from '../routes/production/scan-page';
import { MachinesRoute } from '../routes/production/machines';
import { WageAdvancesRoute } from '../routes/wages/advances';
import { WagePaydayRoute } from '../routes/wages/payday';
import { WagePricesRoute } from '../routes/wages/prices';
import { WageStatementRoute } from '../routes/wages/statement';
import { SeriesRoute } from '../routes/series';
import { OrdersRoute } from '../routes/orders';
import { OrderIssueRoute } from '../routes/order-issue';
import { InvoicesRoute } from '../routes/invoices';
import { CountNewRoute, CountsRoute } from '../routes/counts';
import { CountEntryRoute } from '../routes/count-entry';
import { CustomerReturnsRoute, ScrapRoute } from '../routes/goods-notes';
import { CustomerReturnNewRoute } from '../routes/customer-return-new';
import { ScrapNewRoute } from '../routes/scrap-new';
import { IntegrityRoute } from '../routes/admin/integrity';
import type { ReactNode } from 'react';

/** A route behind a permission: shown if the user holds ANY of the keys. */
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

export const routes: RouteObject[] = [
  // The component gallery and its sample data: loaded in development only, never part of a build.
  ...(import.meta.env.DEV
    ? [
        {
          path: '/dev/ui',
          lazy: async () => ({ Component: (await import('../routes/dev-ui')).DevUiRoute }),
        },
      ]
    : []),
  { path: '/login', element: <LoginRoute /> },
  // The public page is also what a visitor sees at `/` (see RequireAuth); here it opens for signed-in staff too.
  { path: '/home', element: <HomeRoute /> },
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
          { path: 'profile', element: <ProfileRoute /> },
          {
            path: 'approvals',
            // Everybody has a page for what waits for them: a returned receipt goes back to its storekeeper.
            element: <ApprovalsRoute />,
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
            path: 'accounts/suppliers',
            element: (
              <Guarded perms={['supplier_accounts.view']}>
                <SupplierAccountsRoute />
              </Guarded>
            ),
          },
          {
            path: 'accounts/customers',
            element: (
              <Guarded perms={['customer_accounts.view']}>
                <CustomerAccountsRoute />
              </Guarded>
            ),
          },
          {
            path: 'reports',
            element: (
              <Guarded perms={['reports.view']}>
                <ReportsRoute />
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
            path: 'counts/:id',
            element: (
              <Guarded perms={['counts.create']}>
                <CountEntryRoute />
              </Guarded>
            ),
          },
          {
            path: 'customer-returns',
            element: (
              <Guarded
                perms={[
                  'customer_returns.create',
                  'customer_returns.approve',
                  'customer_returns.view',
                ]}
              >
                <CustomerReturnsRoute />
              </Guarded>
            ),
          },
          {
            path: 'customer-returns/new',
            element: (
              <Guarded perms={['customer_returns.create']}>
                <CustomerReturnNewRoute />
              </Guarded>
            ),
          },
          {
            path: 'scrap',
            element: (
              <Guarded perms={['scrap.create', 'scrap.approve', 'scrap.view']}>
                <ScrapRoute />
              </Guarded>
            ),
          },
          {
            path: 'scrap/new',
            element: (
              <Guarded perms={['scrap.create']}>
                <ScrapNewRoute />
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
            path: 'prices',
            element: (
              <Guarded perms={['prices.set', 'price_list.view']}>
                <PricesRoute />
              </Guarded>
            ),
          },
          {
            path: 'production',
            element: (
              <Guarded perms={['production.view']}>
                <BoardRoute />
              </Guarded>
            ),
          },
          {
            path: 'production/output',
            element: (
              <Guarded perms={['production.view']}>
                <OutputRoute />
              </Guarded>
            ),
          },
          {
            path: 'production/scan',
            element: (
              <Guarded perms={['production.view']}>
                <ScanCameraRoute />
              </Guarded>
            ),
          },
          // What a scan card opens. The server answers a storekeeper too, so it has no guard of its own.
          { path: 'c/:code', element: <ScanPageRoute /> },
          {
            path: 'production/machines',
            element: (
              <Guarded perms={['production.view']}>
                <MachinesRoute />
              </Guarded>
            ),
          },
          {
            path: 'wages',
            element: (
              <Guarded perms={['wages.view']}>
                <WagePaydayRoute />
              </Guarded>
            ),
          },
          {
            path: 'wages/worker/:id',
            element: (
              <Guarded perms={['wages.view']}>
                <WageStatementRoute />
              </Guarded>
            ),
          },
          {
            path: 'wages/advances',
            element: (
              <Guarded perms={['wages.advance']}>
                <WageAdvancesRoute />
              </Guarded>
            ),
          },
          {
            path: 'wages/prices',
            element: (
              <Guarded perms={['wages.view']}>
                <WagePricesRoute />
              </Guarded>
            ),
          },
          {
            path: 'fabric/orders',
            element: (
              <Guarded perms={['fabric_orders.manage']}>
                <FabricOrdersRoute />
              </Guarded>
            ),
          },
          {
            path: 'fabric/orders/new',
            element: (
              <Guarded perms={['fabric_orders.manage']}>
                <FabricOrderNewRoute />
              </Guarded>
            ),
          },
          {
            path: 'fabric/issues',
            element: (
              <Guarded perms={['fabric.issue', 'fabric_sales.view']}>
                <FabricIssuesRoute />
              </Guarded>
            ),
          },
          {
            path: 'fabric/issues/new',
            element: (
              <Guarded perms={['fabric.issue']}>
                <FabricIssueNewRoute />
              </Guarded>
            ),
          },
          {
            path: 'fabric/cutting-returns',
            element: (
              <Guarded perms={['fabric.return_from_cutting']}>
                <CuttingReturnsRoute />
              </Guarded>
            ),
          },
          {
            path: 'fabric/cutting-returns/new',
            element: (
              <Guarded perms={['fabric.return_from_cutting']}>
                <CuttingReturnNewRoute />
              </Guarded>
            ),
          },
          {
            path: 'fabric/supplier-returns',
            element: (
              <Guarded perms={['supplier_returns.create']}>
                <SupplierReturnsRoute />
              </Guarded>
            ),
          },
          {
            path: 'fabric/supplier-returns/new',
            element: (
              <Guarded perms={['supplier_returns.create']}>
                <SupplierReturnNewRoute />
              </Guarded>
            ),
          },
          {
            path: 'fabric/makers',
            element: (
              <Guarded perms={['fabric.issue']}>
                <OutsideMakersRoute />
              </Guarded>
            ),
          },
          {
            path: 'cartelas',
            element: (
              <Guarded perms={['items.complete']}>
                <CartelasRoute />
              </Guarded>
            ),
          },
          {
            path: 'fabric/unclassified',
            element: (
              <Guarded perms={['stock.reclassify', 'stock.opening_balance.post']}>
                <UnclassifiedRoute />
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
            path: 'designs',
            element: (
              <Guarded perms={['items.manage']}>
                <DesignsRoute />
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
              <Guarded perms={['imports.run']}>
                <ImportRoute />
              </Guarded>
            ),
          },
          {
            path: 'integrity',
            element: (
              <Guarded perms={['stock.integrity']}>
                <IntegrityRoute />
              </Guarded>
            ),
          },
          { path: '*', element: <ForbiddenPage /> },
        ],
      },
    ],
  },
  { path: '*', element: <Navigate to="/" replace /> },
];

/** On the public address there is only the home page. */
const publicRoutes: RouteObject[] = [
  { path: '/', element: <HomeRoute /> },
  { path: '*', element: <Navigate to="/" replace /> },
];

const router = createBrowserRouter(SITE === 'public' ? publicRoutes : routes);

let restoreStarted = false;

export function AppRouter() {
  // Once per page load: a language switch remounts this component and must not refresh the session again.
  useEffect(() => {
    if (restoreStarted || SITE === 'public') return;
    restoreStarted = true;
    void authStore.restore();
  }, []);
  return <RouterProvider router={router} />;
}
