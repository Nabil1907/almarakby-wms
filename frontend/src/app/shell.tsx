import {
  IconArrowsExchange,
  IconChevronDown,
  IconChecks,
  IconHome,
  IconLayoutKanban,
  IconLayoutSidebarRightCollapse,
  IconMenu2,
  IconPackage,
  IconSettings,
  IconX,
} from '@tabler/icons-react';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { BrandLogo } from '../components/brand-logo';
import { NotificationBell } from '../components/notification-bell';
import { RollScanProvider, ScanBox } from '../components/roll-scan';
import { S } from '../i18n';
import { useAccountFeatures } from '../lib/accounts';
import { useLang } from '../lib/lang';
import { OpenMenuContext, usePinnedPanel } from '../lib/menu';
import { useName } from '../lib/name';
import {
  isActive,
  menuSections,
  visibleNav,
  type MenuSection,
  type NavEntry,
  type NavItem,
  type NavSection,
} from '../lib/nav';
import { useAnyPermission, usePermission, usePermissions, useScopes } from '../lib/permissions';
import { useIsPhone } from '../lib/phone';
import { useReportList } from '../lib/reports';
import { WithName } from '../routes/home-name';
import { UserMenu } from './user-menu';

export { ADMIN_ENTRY_PERMS as ADMIN_PERMISSIONS } from '../lib/nav';

/** "المصنع الأول" when every grant of the user is inside one factory, otherwise "كل المصانع". */
function useFactoryLabel(): string {
  const name = useName();
  const { data: permissions } = usePermissions();
  const { data: scopes } = useScopes();
  const factoryIds = new Set<string>();
  for (const p of permissions ?? []) {
    for (const s of p.scopes) {
      if (s.type === 'ALL') return S.ds.allFactories;
      if (s.factoryId) factoryIds.add(s.factoryId);
      else if (s.warehouseId) {
        const w = scopes?.warehouses.find((x) => x.id === s.warehouseId);
        if (w) factoryIds.add(w.factoryId);
      }
    }
  }
  if (factoryIds.size !== 1) return S.ds.allFactories;
  return name(scopes?.factories.find((f) => f.id === [...factoryIds][0])) || S.ds.allFactories;
}

interface PageLink {
  key: string;
  label: string;
  to: string;
  on: boolean;
}

/** A section's pages; the reports page is listed as the reports themselves. */
function usePageLinks(): (s: MenuSection) => PageLink[] {
  const { pathname, search } = useLocation();
  const lang = useLang();
  const { data } = useReportList(usePermission('reports.view'));
  const reports = Array.isArray(data) ? data : [];
  const shown = new URLSearchParams(search).get('report') ?? reports[0]?.key;
  const page = (p: NavItem) => ({
    key: p.key,
    label: p.label,
    to: p.to,
    on: isActive(p, pathname),
  });
  return (s) =>
    s.pages.flatMap((p) =>
      p.key === 'reports' && reports.length
        ? reports.map((r) => ({
            key: r.key,
            label: r[lang],
            to: `/reports?report=${r.key}`,
            on: isActive(p, pathname) && r.key === shown,
          }))
        : [page(p)],
    );
}

type Badges = Record<string, number>;
const countOf = (s: MenuSection, badges: Badges) =>
  s.pages.reduce((n, p) => n + (badges[p.key] ?? 0), 0);

function Pages({
  section,
  badges,
  onPick,
}: {
  section: MenuSection;
  badges: Badges;
  onPick: () => void;
}) {
  const links = usePageLinks()(section);
  return (
    <>
      {links.map((l) => (
        <Link
          key={l.key}
          to={l.to}
          className={`ds-pg${l.on ? ' on' : ''}`}
          aria-current={l.on ? 'page' : undefined}
          onClick={onPick}
        >
          <span>{l.label}</span>
          {!!badges[l.key] && <span className="ds-badge soft">{badges[l.key]}</span>}
        </Link>
      ))}
    </>
  );
}

/**
 * The app shell: a narrow strip with one icon for each section, and a panel with the pages of the open one. The panel
 * stays beside the page where there is room, and opens over it elsewhere. A phone has a bar at the bottom instead.
 */
export function Shell({
  nav,
  sections = [],
  sub,
  switchTo,
  badges = {},
}: {
  nav: NavEntry[];
  sections?: NavSection[];
  /** Line under the brand; defaults to the user's factory. */
  sub?: string;
  switchTo?: { label: string; short: string; to: string; perms: readonly string[] };
  badges?: Badges;
}) {
  const { data: permissions } = usePermissions();
  const { pathname, search } = useLocation();
  const anySwitch = useAnyPermission(switchTo?.perms ?? []);
  const canSwitch = !!switchTo && (switchTo.perms.length === 0 || anySwitch);
  const factoryLabel = useFactoryLabel();
  const phone = useIsPhone();
  const { pinned, setPinned } = usePinnedPanel(pathname);
  // Whatever was opened belongs to the page it was opened on, so moving to another page closes it.
  const here = pathname + search;
  const [openOn, setOpenOn] = useState<{ key: string; at: string } | null>(null);
  const [menuOn, setMenuOn] = useState<string | null>(null);
  const opened = openOn?.at === here ? openOn.key : null;
  const menu = menuOn === here;
  const setOpened = (key: string | null) => setOpenOn(key ? { key, at: here } : null);
  const setMenu = (on: boolean) => setMenuOn(on ? here : null);
  const aside = useRef<HTMLElement>(null);

  const mayAccounts = usePermission('customer_accounts.view');
  const { data: features } = useAccountFeatures(mayAccounts);
  const visible = visibleNav(nav, permissions, { customerAccounts: features?.customers });
  const groups = menuSections(sections, visible);
  const single = visible.filter(
    (e): e is NavItem => e !== 'sep' && !sections.some((s) => s.pages.includes(e.key)),
  );
  const current = groups.find((s) => s.pages.some((p) => isActive(p, pathname)));
  const panel = groups.find((s) => s.key === opened) ?? (pinned ? current : undefined);
  const beside = pinned && !!current;

  useEffect(() => {
    if (!opened) return;
    const away = (e: MouseEvent) => !aside.current?.contains(e.target as Node) && setOpenOn(null);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpenOn(null);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [opened]);

  const pick = (key: string) => {
    if (panel?.key === key) {
      // The panel in its place is put away for good; one that was only opened to look closes.
      if (!opened && beside) setPinned(false);
      setOpened(null);
      return;
    }
    // Asking for the section one is already in, where there is room for it, brings the panel back.
    if (key === current?.key) setPinned(true);
    setOpened(key);
  };

  return (
    <RollScanProvider>
      <OpenMenuContext.Provider value={() => setMenu(true)}>
        <div className={`ds-app${beside ? ' beside' : ''}`}>
          {!phone && (
            <aside className="ds-side" aria-label={S.ds.menu} ref={aside}>
              <nav className="ds-rail">
                <span className="ds-raillogo">
                  <BrandLogo kind="shield" height={38} />
                </span>
                {single.map((e) => (
                  <Link
                    key={e.key}
                    to={e.to}
                    className={`ds-nv${isActive(e, pathname) ? ' on' : ''}`}
                    aria-current={isActive(e, pathname) ? 'page' : undefined}
                  >
                    <e.icon size={22} aria-hidden />
                    <span>{e.key === 'approvals' ? S.menu.approvals : e.label}</span>
                    {e.key !== 'dash' && !!badges[e.key] && (
                      <span className="ds-badge">{badges[e.key]}</span>
                    )}
                  </Link>
                ))}
                {groups.map((s) => (
                  <button
                    key={s.key}
                    type="button"
                    className={`ds-nv${s.key === current?.key ? ' on' : ''}${s.key === opened ? ' open' : ''}`}
                    aria-expanded={panel?.key === s.key}
                    onClick={() => pick(s.key)}
                  >
                    <s.icon size={22} aria-hidden />
                    <span>{s.label}</span>
                    {!!countOf(s, badges) && (
                      <span className="ds-badge soft">{countOf(s, badges)}</span>
                    )}
                  </button>
                ))}
                {canSwitch && (
                  <Link to={switchTo.to} className="ds-nv end" aria-label={switchTo.label}>
                    {switchTo.to === '/' ? (
                      <IconArrowsExchange size={22} aria-hidden />
                    ) : (
                      <IconSettings size={22} aria-hidden />
                    )}
                    <span>{switchTo.short}</span>
                  </Link>
                )}
              </nav>
              {panel && (
                <div className={`ds-panelnav${beside ? '' : ' over'}`}>
                  <div className="hd">
                    <h2>{panel.label}</h2>
                    <button
                      type="button"
                      className="ds-x"
                      aria-label={S.menu.hide}
                      onClick={() => {
                        setOpened(null);
                        if (beside) setPinned(false);
                      }}
                    >
                      <IconLayoutSidebarRightCollapse size={20} className="ds-flip" aria-hidden />
                    </button>
                  </div>
                  <Pages section={panel} badges={badges} onPick={() => setOpened(null)} />
                </div>
              )}
            </aside>
          )}
          {!phone && <div className={`ds-navscrim${opened ? ' on' : ''}`} aria-hidden />}
          <div className="ds-main">
            <div className="ds-topbar">
              {phone && <BrandLogo kind="shield" height={30} />}
              <ScanBox />
              <span className="gap" />
              <NotificationBell />
              <UserMenu factory={sub ?? factoryLabel} />
            </div>
            <main className="ds-content">
              <Outlet />
            </main>
          </div>
          {phone && (
            <BottomBar visible={visible} badges={badges} menu={menu} onMenu={() => setMenu(true)} />
          )}
          {phone && menu && (
            <PhoneMenu
              single={single}
              groups={groups}
              badges={badges}
              current={current?.key}
              onClose={() => setMenu(false)}
            >
              {canSwitch && (
                <Link to={switchTo.to} className="ds-mrow">
                  <IconSettings size={22} aria-hidden />
                  <span>{switchTo.label}</span>
                </Link>
              )}
            </PhoneMenu>
          )}
        </div>
      </OpenMenuContext.Provider>
    </RollScanProvider>
  );
}

/** What a phone keeps under the thumb. The production pages have their own bar, with the same menu button. */
function BottomBar({
  visible,
  badges,
  menu,
  onMenu,
}: {
  visible: NavEntry[];
  badges: Badges;
  menu: boolean;
  onMenu: () => void;
}) {
  const { pathname } = useLocation();
  const QUICK: Record<string, [string, typeof IconHome]> = {
    dash: [S.nav.home, IconHome],
    approvals: [S.menu.approvals, IconChecks],
    production: [S.prod.phone.stages, IconLayoutKanban],
    stock: [S.nav.stock, IconPackage],
  };
  if (
    ['/production', '/production/output', '/production/scan'].includes(pathname) ||
    pathname.startsWith('/c/')
  )
    return null;
  const items = visible.filter((e): e is NavItem => e !== 'sep' && e.key in QUICK);
  return (
    <nav className="ds-bottom" aria-label={S.menu.quick}>
      {items.map((e) => {
        const [label, Icon] = QUICK[e.key];
        return (
          <Link key={e.key} to={e.to} className={!menu && isActive(e, pathname) ? 'on' : ''}>
            <Icon size={23} aria-hidden />
            {label}
            {e.key === 'approvals' && !!badges.approvals && (
              <span className="ds-badge">{badges.approvals}</span>
            )}
          </Link>
        );
      })}
      <button type="button" aria-expanded={menu} className={menu ? 'on' : ''} onClick={onMenu}>
        <IconMenu2 size={23} aria-hidden />
        {S.menu.menu}
      </button>
    </nav>
  );
}

function PhoneMenu({
  single,
  groups,
  badges,
  current,
  onClose,
  children,
}: {
  single: NavItem[];
  groups: MenuSection[];
  badges: Badges;
  current?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(current ?? '');
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose]);
  return (
    <div className="ds-phonemenu" role="dialog" aria-modal="true" aria-label={S.menu.menu}>
      <div className="hd">
        <BrandLogo kind="shield" height={30} />
        <b>
          <WithName>{S.ds.brand}</WithName>
        </b>
        <button type="button" className="ds-x" aria-label={S.menu.hide} onClick={onClose} autoFocus>
          <IconX size={22} aria-hidden />
        </button>
      </div>
      <nav>
        {single.map((e) => (
          <Link key={e.key} to={e.to} className="ds-mrow" onClick={onClose}>
            <e.icon size={22} aria-hidden />
            <span>{e.key === 'approvals' ? S.menu.approvals : e.label}</span>
            {e.key !== 'dash' && !!badges[e.key] && (
              <span className="ds-badge">{badges[e.key]}</span>
            )}
          </Link>
        ))}
        {groups.map((s) => (
          <Fragment key={s.key}>
            <button
              type="button"
              className={`ds-mrow${open === s.key ? ' open' : ''}`}
              aria-expanded={open === s.key}
              onClick={() => setOpen(open === s.key ? '' : s.key)}
            >
              <s.icon size={22} aria-hidden />
              <span>{s.label}</span>
              {!!countOf(s, badges) && <span className="ds-badge soft">{countOf(s, badges)}</span>}
              <IconChevronDown size={18} className="chev" aria-hidden />
            </button>
            {open === s.key && (
              <div className="ds-msub">
                <Pages section={s} badges={badges} onPick={onClose} />
              </div>
            )}
          </Fragment>
        ))}
        {children}
      </nav>
    </div>
  );
}
