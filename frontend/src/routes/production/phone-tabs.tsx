import { IconLayoutKanban, IconMenu2, IconNeedleThread, IconScan } from '@tabler/icons-react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { S } from '../../i18n';
import { useOpenMenu } from '../../lib/menu';

const t = S.prod.phone;

/** PS-25: the things a supervisor does among the machines, under the thumb. Only phones show it. */
export function PhoneTabs() {
  const openMenu = useOpenMenu();
  const scanning = useLocation().pathname.startsWith('/c/');
  return (
    <nav className="pt-tabs" aria-label={S.prod.nav.board}>
      <NavLink to="/production" end>
        <IconLayoutKanban size={22} aria-hidden /> {t.stages}
      </NavLink>
      <Link to="/production/scan" className={scanning ? 'active' : undefined}>
        <IconScan size={22} aria-hidden /> {S.prod.scan.tab}
      </Link>
      <NavLink to="/production/output">
        <IconNeedleThread size={22} aria-hidden /> {t.record}
      </NavLink>
      {openMenu && (
        <button type="button" onClick={openMenu}>
          <IconMenu2 size={22} aria-hidden /> {S.menu.menu}
        </button>
      )}
    </nav>
  );
}
