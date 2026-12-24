import {
  IconDeviceDesktop,
  IconKey,
  IconLogout,
  IconMenu2,
  IconMoon,
  IconSun,
} from '@tabler/icons-react';
import { useMantineColorScheme } from '@mantine/core';
import { useEffect, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { S } from '../i18n';
import { authStore, useAuth } from '../lib/auth-store';
import { formatDate } from '../lib/format';
import { BrandLogo } from '../components/brand-logo';
import { LangSwitch } from '../components/lang-switch';
import { Avatar } from '../components/avatar';
import { NotificationBell } from '../components/notification-bell';
import { RollScanProvider, ScanBox } from '../components/roll-scan';
import { useName } from '../lib/name';
import { useAccountFeatures } from '../lib/accounts';
import { isActive, visibleNav, type NavEntry } from '../lib/nav';
import { useAnyPermission, usePermission, usePermissions, useScopes } from '../lib/permissions';
import { useThemeMode, type ThemeMode } from '../lib/theme-mode';
import { queryClient } from './providers';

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

const THEME_ICON: Record<ThemeMode, typeof IconSun> = {
  system: IconDeviceDesktop,
  light: IconSun,
  dark: IconMoon,
};
const NEXT: Record<ThemeMode, ThemeMode> = { system: 'light', light: 'dark', dark: 'system' };

/** The app shell (.app / .side / .topbar): sidebar on the inline-start side, off-canvas under 900px. */
export function Shell({
  nav,
  sub,
  switchTo,
  badges = {},
}: {
  nav: NavEntry[];
  /** Line under the brand; defaults to the user's factory. */
  sub?: string;
  switchTo?: { label: string; to: string; perms: readonly string[] };
  badges?: Record<string, number>;
}) {
  const [open, setOpen] = useState(false);
  const { user } = useAuth();
  const name = useName();
  const { data: permissions } = usePermissions();
  const location = useLocation();
  const navigate = useNavigate();
  const anySwitch = useAnyPermission(switchTo?.perms ?? []);
  const canSwitch = !!switchTo && (switchTo.perms.length === 0 || anySwitch);
  const factoryLabel = useFactoryLabel();
  const [mode, setMode] = useThemeMode(user?.id);
  const { setColorScheme } = useMantineColorScheme();
  useEffect(() => setColorScheme(mode === 'system' ? 'auto' : mode), [mode, setColorScheme]);
  useEffect(() => setOpen(false), [location.pathname]);

  const logout = async () => {
    await authStore.signOut();
    queryClient.clear();
    navigate('/login', { replace: true });
  };
  const mayAccounts = usePermission('customer_accounts.view');
  const { data: features } = useAccountFeatures(mayAccounts);
  const items = visibleNav(nav, permissions, { customerAccounts: features?.customers });
  const ThemeIcon = THEME_ICON[mode];

  return (
    <RollScanProvider>
      <div className={`ds-app${open ? ' navopen' : ''}`}>
        <aside className="ds-side" aria-label={S.ds.menu}>
          <div className="ds-brand">
            <BrandLogo kind="shield" on="dark-bg" height={32} />
            <b>{S.ds.brand}</b>
            <small>{sub ?? factoryLabel}</small>
          </div>
          <nav>
            {items.map((e, i) =>
              e === 'sep' ? (
                <hr key={`s${i}`} />
              ) : (
                <Link
                  key={e.key}
                  to={e.to}
                  className={`ds-nv${isActive(e, location.pathname) ? ' on' : ''}`}
                >
                  <span className="ic">
                    <e.icon size={20} aria-hidden />
                  </span>
                  <span className="tx">{e.label}</span>
                  {!!badges[e.key] && <span className="ds-badge">{badges[e.key]}</span>}
                </Link>
              ),
            )}
            {switchTo && canSwitch && (
              <>
                <hr />
                <Link to={switchTo.to} className="ds-nv">
                  <span className="tx">{switchTo.label}</span>
                </Link>
              </>
            )}
          </nav>
          <div className="ds-me">
            <Link to="/profile" className="ds-mylink" title={S.profile.title}>
              <Avatar person={user} />
              <span>
                <b>{name(user)}</b>
                <small>{user?.username}</small>
              </span>
            </Link>
            <button
              type="button"
              className="ds-btn ghost sm inv"
              onClick={() => setMode(NEXT[mode])}
              aria-label={`${S.ds.themeLabel}: ${S.ds.theme[mode]}`}
              title={`${S.ds.themeLabel}: ${S.ds.theme[mode]}`}
            >
              <ThemeIcon size={16} />
            </button>
            <Link to="/change-password" className="ds-btn ghost sm inv">
              <IconKey size={16} aria-hidden /> {S.changePassword.link}
            </Link>
            <button type="button" className="ds-btn ghost sm inv" onClick={logout}>
              <IconLogout size={16} aria-hidden /> {S.ds.exit}
            </button>
          </div>
        </aside>
        <div className="ds-scrim" onClick={() => setOpen(false)} />
        <div className="ds-main">
          <div className="ds-topbar">
            <button
              type="button"
              className="ds-btn ghost sm ds-menu"
              onClick={() => setOpen((v) => !v)}
              aria-label={S.ds.menu}
            >
              <IconMenu2 size={18} />
            </button>
            <span className="ds-sync on">● {S.ds.synced}</span>
            <ScanBox />
            <NotificationBell />
            <LangSwitch />
            <span className="today">{formatDate(new Date())}</span>
          </div>
          <main className="ds-content">
            <Outlet />
          </main>
        </div>
      </div>
    </RollScanProvider>
  );
}
