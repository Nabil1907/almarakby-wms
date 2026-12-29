import { IconLayoutKanban, IconMenu2, IconNeedleThread } from '@tabler/icons-react';
import { NavLink } from 'react-router-dom';
import { S } from '../../i18n';
import { useOpenMenu } from '../../lib/menu';

const t = S.prod.phone;

/** PS-25: the two things a supervisor does among the machines, under the thumb. Only phones show it. */
export function PhoneTabs() {
  const openMenu = useOpenMenu();
  return (
    <nav className="pt-tabs" aria-label={S.prod.nav.board}>
      <NavLink to="/production" end>
        <IconLayoutKanban size={22} aria-hidden /> {t.stages}
      </NavLink>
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
