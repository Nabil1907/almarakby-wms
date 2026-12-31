import {
  IconArrowBackUp,
  IconArrowsExchange,
  IconClipboardList,
  IconColorSwatch,
  IconHelpCircle,
  IconNeedleThread,
  IconPalette,
  IconScissors,
  IconTruckReturn,
  IconBuildingFactory2,
  IconCash,
  IconChecks,
  IconClipboardCheck,
  IconCoin,
  IconCurrencyDollar,
  IconFileImport,
  IconFileInvoice,
  IconHanger,
  IconHistory,
  IconHome,
  IconLock,
  IconPackage,
  IconPackageImport,
  IconReceipt,
  IconReportAnalytics,
  IconUserDollar,
  IconWallet,
  IconRuler,
  IconSettings,
  IconShirt,
  IconStack2,
  IconTags,
  IconUsers,
  IconUserShield,
  IconBuildingWarehouse,
  IconDatabase,
  IconTruckDelivery,
  IconListSearch,
  IconKey,
  type Icon,
  IconArrowBackUpDouble,
  IconLayoutKanban,
  IconListCheck,
  IconListDetails,
  IconShieldCheck,
  IconTrash,
} from '@tabler/icons-react';
import { S } from '../i18n';
import { allows, type MyPermission } from './permissions';

export interface NavItem {
  key: string;
  label: string;
  to: string;
  icon: Icon;
  /** The user sees the item when they hold ANY of these (no perms = everyone). */
  perms?: readonly string[];
  /** Matches by prefix (the dashboard matches only "/"). */
  exact?: boolean;
  /** With `exact`: pages opened from this one, under another address. */
  under?: string;
  /** Hidden until this part of the system is switched on in the settings. */
  feature?: 'customerAccounts';
}
export type NavEntry = NavItem | 'sep';

const TRANSFER = [
  'transfers.create',
  'transfers.approve',
  'transfers.send',
  'transfers.receive',
  'transfers.decide_diff',
];

/** Operations area: the order follows the prototype's navItems(), but visibility comes from permissions. */
export const OPS_NAV: NavEntry[] = [
  {
    key: 'dash',
    get label() {
      return S.nav.home;
    },
    to: '/',
    icon: IconHome,
    exact: true,
  },
  {
    key: 'approvals',
    get label() {
      return S.nav.approvals;
    },
    to: '/approvals',
    icon: IconChecks,
  },
  'sep',
  {
    key: 'receipts',
    get label() {
      return S.nav.receipts;
    },
    to: '/receipts',
    icon: IconPackageImport,
    perms: ['receipts.create', 'receipts.confirm', 'receipts.price'],
  },
  {
    key: 'cartelas',
    get label() {
      return S.cart.nav;
    },
    to: '/cartelas',
    icon: IconColorSwatch,
    perms: ['items.complete'],
  },
  {
    key: 'pricing',
    get label() {
      return S.nav.pricing;
    },
    to: '/pricing',
    icon: IconCurrencyDollar,
    perms: ['receipts.price'],
  },
  {
    key: 'transfers',
    get label() {
      return S.nav.transfers;
    },
    to: '/transfers',
    icon: IconArrowsExchange,
    perms: TRANSFER,
  },
  'sep',
  {
    key: 'fabricOrders',
    get label() {
      return S.fab.nav.orders;
    },
    to: '/fabric/orders',
    icon: IconClipboardList,
    perms: ['fabric_orders.manage'],
  },
  {
    key: 'fabricIssues',
    get label() {
      return S.fab.nav.issues;
    },
    to: '/fabric/issues',
    icon: IconScissors,
    perms: ['fabric.issue', 'fabric_sales.view'],
  },
  {
    key: 'cuttingReturns',
    get label() {
      return S.fab.nav.cuttingReturns;
    },
    to: '/fabric/cutting-returns',
    icon: IconArrowBackUp,
    perms: ['fabric.return_from_cutting'],
  },
  {
    key: 'supplierReturns',
    get label() {
      return S.fab.nav.supplierReturns;
    },
    to: '/fabric/supplier-returns',
    icon: IconTruckReturn,
    perms: ['supplier_returns.create'],
  },
  {
    key: 'makers',
    get label() {
      return S.fab.nav.makers;
    },
    to: '/fabric/makers',
    icon: IconNeedleThread,
    perms: ['fabric.issue'],
  },
  {
    key: 'unclassified',
    get label() {
      return S.fab.nav.unclassified;
    },
    to: '/fabric/unclassified',
    icon: IconHelpCircle,
    perms: ['stock.reclassify', 'stock.opening_balance.post'],
  },
  'sep',
  {
    key: 'finishedReceipts',
    get label() {
      return S.fin.nav.finishedReceipts;
    },
    to: '/finished/receipts',
    icon: IconHanger,
    perms: ['finished.receive'],
  },
  {
    key: 'series',
    get label() {
      return S.fin.nav.series;
    },
    to: '/series',
    icon: IconStack2,
    perms: ['series.view', 'series.reconcile', 'series.manage'],
  },
  'sep',
  {
    key: 'production',
    get label() {
      return S.prod.nav.board;
    },
    to: '/production',
    icon: IconLayoutKanban,
    exact: true,
    perms: ['production.view'],
  },
  {
    key: 'productionOutput',
    get label() {
      return S.prod.nav.output;
    },
    to: '/production/output',
    icon: IconListDetails,
    perms: ['production.view'],
  },
  {
    key: 'productionMachines',
    get label() {
      return S.prod.nav.machines;
    },
    to: '/production/machines',
    icon: IconNeedleThread,
    perms: ['production.view'],
  },
  'sep',
  {
    key: 'wages',
    get label() {
      return S.wages.nav.payday;
    },
    to: '/wages',
    icon: IconCash,
    exact: true,
    under: '/wages/worker',
    perms: ['wages.view'],
  },
  {
    key: 'wageAdvances',
    get label() {
      return S.wages.nav.advances;
    },
    to: '/wages/advances',
    icon: IconCash,
    perms: ['wages.advance'],
  },
  {
    key: 'wagePrices',
    get label() {
      return S.wages.nav.prices;
    },
    to: '/wages/prices',
    icon: IconCash,
    perms: ['wages.view'],
  },
  'sep',
  {
    key: 'orders',
    get label() {
      return S.fin.nav.orders;
    },
    to: '/orders',
    icon: IconShirt,
    perms: ['orders.create', 'finished.issue'],
  },
  {
    key: 'invoices',
    get label() {
      return S.fin.nav.invoices;
    },
    to: '/invoices',
    icon: IconReceipt,
    perms: ['sales.invoice', 'invoices.view'],
  },
  {
    key: 'customerReturns',
    get label() {
      return S.cyc.nav.returns;
    },
    to: '/customer-returns',
    icon: IconArrowBackUpDouble,
    perms: ['customer_returns.create', 'customer_returns.approve', 'customer_returns.view'],
  },
  {
    key: 'prices',
    get label() {
      return S.fin.nav.prices;
    },
    to: '/prices',
    icon: IconFileInvoice,
    perms: ['prices.set', 'price_list.view'],
  },
  'sep',
  {
    key: 'stock',
    get label() {
      return S.nav.stock;
    },
    to: '/stock',
    icon: IconPackage,
    perms: ['stock.view'],
  },
  {
    key: 'rolls',
    get label() {
      return S.nav.rolls;
    },
    to: '/rolls',
    icon: IconStack2,
    perms: ['rolls.view'],
  },
  {
    key: 'moves',
    get label() {
      return S.nav.moves;
    },
    to: '/moves',
    icon: IconHistory,
    perms: ['reports.view', 'stock.view'],
  },
  {
    key: 'supplierAccounts',
    get label() {
      return S.acc.suppliers.title;
    },
    to: '/accounts/suppliers',
    icon: IconWallet,
    perms: ['supplier_accounts.view'],
  },
  {
    key: 'customerAccounts',
    get label() {
      return S.acc.customers.title;
    },
    to: '/accounts/customers',
    icon: IconUserDollar,
    perms: ['customer_accounts.view'],
    feature: 'customerAccounts',
  },
  {
    key: 'reports',
    get label() {
      return S.rep.title;
    },
    to: '/reports',
    icon: IconReportAnalytics,
    perms: ['reports.view'],
  },
  {
    key: 'counts',
    get label() {
      return S.cyc.nav.counts;
    },
    to: '/counts',
    icon: IconListCheck,
    perms: ['counts.create', 'counts.approve'],
  },
  {
    key: 'scrap',
    get label() {
      return S.cyc.nav.scrap;
    },
    to: '/scrap',
    icon: IconTrash,
    perms: ['scrap.create', 'scrap.approve', 'scrap.view'],
  },
  {
    key: 'opening',
    get label() {
      return S.nav.openingBalance;
    },
    to: '/opening-balance',
    icon: IconClipboardCheck,
    perms: ['stock.opening_balance', 'stock.opening_balance.post'],
  },
  'sep',
  {
    key: 'items',
    get label() {
      return S.nav.items;
    },
    to: '/items',
    icon: IconTags,
    perms: ['stock.view'],
  },
  {
    key: 'parties',
    get label() {
      return S.nav.parties;
    },
    to: '/parties',
    icon: IconUsers,
    perms: ['parties.manage'],
  },
];

/** The admin portal: the Sprint 1 screens, then master data. */
export const ADMIN_NAV: NavEntry[] = [
  {
    key: 'users',
    get label() {
      return S.nav.users;
    },
    to: '/admin/users',
    icon: IconLock,
    perms: ['users.manage'],
  },
  {
    key: 'roles',
    get label() {
      return S.nav.roles;
    },
    to: '/admin/roles',
    icon: IconUserShield,
    perms: ['roles.manage'],
  },
  {
    key: 'delegations',
    get label() {
      return S.nav.delegations;
    },
    to: '/admin/delegations',
    icon: IconKey,
    perms: ['permissions.grant'],
  },
  {
    key: 'audit',
    get label() {
      return S.nav.audit;
    },
    to: '/admin/audit',
    icon: IconListSearch,
    perms: ['audit.view'],
  },
  'sep',
  {
    key: 'structure',
    get label() {
      return S.nav.structure;
    },
    to: '/admin/structure',
    icon: IconBuildingFactory2,
    perms: ['warehouses.manage'],
  },
  {
    key: 'a-items',
    get label() {
      return S.nav.items;
    },
    to: '/admin/items',
    icon: IconTags,
    perms: ['items.manage'],
  },
  {
    key: 'designs',
    get label() {
      return S.fab.nav.designs;
    },
    to: '/admin/designs',
    icon: IconPalette,
    perms: ['items.manage'],
  },
  {
    key: 'units',
    get label() {
      return S.nav.units;
    },
    to: '/admin/units',
    icon: IconRuler,
    perms: ['items.manage'],
  },
  {
    key: 'currencies',
    get label() {
      return S.nav.currencies;
    },
    to: '/admin/currencies',
    icon: IconCoin,
    perms: ['settings.manage'],
  },
  {
    key: 'settings',
    get label() {
      return S.nav.settings;
    },
    to: '/admin/settings',
    icon: IconSettings,
    perms: ['settings.manage'],
  },
  {
    key: 'import',
    get label() {
      return S.nav.import;
    },
    to: '/admin/import',
    icon: IconFileImport,
    perms: ['imports.run'],
  },
  {
    key: 'integrity',
    get label() {
      return S.cyc.nav.integrity;
    },
    to: '/admin/integrity',
    icon: IconShieldCheck,
    perms: ['stock.integrity'],
  },
];

/** Holding any of these shows the administration section. Business keys never belong here. */
export const ADMIN_ENTRY_PERMS = [
  'users.manage',
  'roles.manage',
  'permissions.grant',
  'audit.view',
  'warehouses.manage',
  'items.manage',
  'settings.manage',
  'imports.run',
  'stock.integrity',
] as const;

/** Keeps the items the user may see; separators are collapsed so none leads, trails or doubles. */
export function visibleNav(
  entries: NavEntry[],
  permissions: MyPermission[] | undefined,
  features: { customerAccounts?: boolean } = {},
): NavEntry[] {
  const kept = entries.filter(
    (e) =>
      e === 'sep' ||
      ((!e.feature || !!features[e.feature]) &&
        (!e.perms || e.perms.some((p) => allows(permissions, p)))),
  );
  const out: NavEntry[] = [];
  for (const e of kept) {
    if (e === 'sep' && (out.length === 0 || out[out.length - 1] === 'sep')) continue;
    out.push(e);
  }
  if (out[out.length - 1] === 'sep') out.pop();
  return out;
}

/** One entry of the side menu: a name for a group of pages. The pages keep their own permissions. */
export interface NavSection {
  key: string;
  label: string;
  icon: Icon;
  /** Keys of the pages, in the order the panel shows them. */
  pages: readonly string[];
}

export const OPS_SECTIONS: NavSection[] = [
  {
    key: 's-buying',
    get label() {
      return S.menu.buying;
    },
    icon: IconTruckDelivery,
    pages: ['receipts', 'cartelas', 'pricing', 'supplierReturns', 'supplierAccounts'],
  },
  {
    key: 's-fabric',
    get label() {
      return S.menu.fabric;
    },
    icon: IconScissors,
    pages: ['fabricIssues', 'cuttingReturns', 'rolls', 'fabricOrders', 'unclassified'],
  },
  {
    key: 's-production',
    get label() {
      return S.menu.production;
    },
    icon: IconNeedleThread,
    pages: [
      'production',
      'productionOutput',
      'productionMachines',
      'series',
      'makers',
      'finishedReceipts',
    ],
  },
  {
    key: 's-wages',
    get label() {
      return S.menu.wages;
    },
    icon: IconCash,
    pages: ['wages', 'wageAdvances', 'wagePrices'],
  },
  {
    key: 's-sales',
    get label() {
      return S.menu.sales;
    },
    icon: IconReceipt,
    pages: ['orders', 'invoices', 'customerReturns', 'prices', 'customerAccounts'],
  },
  {
    key: 's-stores',
    get label() {
      return S.menu.stores;
    },
    icon: IconBuildingWarehouse,
    pages: ['stock', 'transfers', 'counts', 'scrap', 'moves', 'opening'],
  },
  {
    key: 's-reports',
    get label() {
      return S.rep.title;
    },
    icon: IconReportAnalytics,
    pages: ['reports'],
  },
  {
    key: 's-data',
    get label() {
      return S.menu.data;
    },
    icon: IconDatabase,
    pages: ['items', 'parties'],
  },
];

export const ADMIN_SECTIONS: NavSection[] = [
  {
    key: 's-people',
    get label() {
      return S.nav.users;
    },
    icon: IconUsers,
    pages: ['users', 'roles', 'delegations', 'audit'],
  },
  {
    key: 's-master',
    get label() {
      return S.menu.data;
    },
    icon: IconDatabase,
    pages: ['structure', 'a-items', 'designs', 'units', 'currencies'],
  },
  {
    key: 's-system',
    get label() {
      return S.menu.system;
    },
    icon: IconSettings,
    pages: ['settings', 'import', 'integrity'],
  },
];

export interface MenuSection extends Omit<NavSection, 'pages'> {
  pages: NavItem[];
}

/** The sections that hold at least one of the pages this person may see. */
export function menuSections(sections: NavSection[], visible: NavEntry[]): MenuSection[] {
  const byKey = new Map(visible.flatMap((e) => (e === 'sep' ? [] : [[e.key, e] as const])));
  return sections
    .map((s) => ({
      key: s.key,
      label: s.label,
      icon: s.icon,
      pages: s.pages.flatMap((k) => byKey.get(k) ?? []),
    }))
    .filter((s) => s.pages.length > 0);
}

export const isActive = (item: NavItem, pathname: string) =>
  item.exact
    ? pathname === item.to || (!!item.under && pathname.startsWith(`${item.under}/`))
    : pathname === item.to || pathname.startsWith(`${item.to}/`);

export type { Icon };
