import {
  IconChevronDown,
  IconDeviceDesktop,
  IconKey,
  IconLogout,
  IconMoon,
  IconSun,
  IconUser,
} from '@tabler/icons-react';
import { useMantineColorScheme } from '@mantine/core';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Avatar } from '../components/avatar';
import { LangSwitch } from '../components/lang-switch';
import { S } from '../i18n';
import { authStore, useAuth } from '../lib/auth-store';
import { useName } from '../lib/name';
import { useThemeMode, type ThemeMode } from '../lib/theme-mode';
import { queryClient } from './providers';

const THEMES: [ThemeMode, typeof IconSun][] = [
  ['light', IconSun],
  ['dark', IconMoon],
  ['system', IconDeviceDesktop],
];

/** The person at the end of the top bar: their page, password, language, light or dark, and the way out. */
export function UserMenu({ factory }: { factory: string }) {
  const { user } = useAuth();
  const name = useName();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useThemeMode(user?.id);
  const { setColorScheme } = useMantineColorScheme();
  useEffect(() => setColorScheme(mode === 'system' ? 'auto' : mode), [mode, setColorScheme]);
  useEffect(() => setOpen(false), [location.pathname]);
  useEffect(() => {
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const logout = async () => {
    await authStore.signOut();
    queryClient.clear();
    navigate('/login', { replace: true });
  };

  return (
    <div
      className="ds-user"
      ref={box}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return;
        setOpen(false);
        box.current?.querySelector('button')?.focus();
      }}
    >
      <button
        type="button"
        className="ds-userbtn"
        aria-expanded={open}
        aria-label={`${S.menu.account}: ${name(user)}`}
        onClick={() => setOpen((v) => !v)}
      >
        <Avatar person={user} size={34} />
        <b>{name(user)}</b>
        <IconChevronDown size={16} aria-hidden />
      </button>
      {open && (
        <div className="ds-userpop">
          <div className="who">
            <b>{name(user)}</b>
            <small>
              <bdi>{user?.username}</bdi> · {factory}
            </small>
          </div>
          <Link to="/profile">
            <IconUser size={18} aria-hidden /> {S.profile.title}
          </Link>
          <Link to="/change-password">
            <IconKey size={18} aria-hidden /> {S.changePassword.link}
          </Link>
          <div className="set">
            <LangSwitch />
            <div className="ds-langsw" role="group" aria-label={S.ds.themeLabel}>
              {THEMES.map(([m, Icon]) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={mode === m}
                  aria-label={S.ds.theme[m]}
                  title={S.ds.theme[m]}
                  className={mode === m ? 'on' : ''}
                  onClick={() => setMode(m)}
                >
                  <Icon size={18} aria-hidden />
                </button>
              ))}
            </div>
          </div>
          <button type="button" onClick={() => void logout()}>
            <IconLogout size={18} aria-hidden /> {S.ds.exit}
          </button>
        </div>
      )}
    </div>
  );
}
