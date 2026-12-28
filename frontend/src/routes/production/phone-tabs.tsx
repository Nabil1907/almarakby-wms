import { IconLayoutKanban, IconNeedleThread } from '@tabler/icons-react';
import { NavLink } from 'react-router-dom';
import { S } from '../../i18n';

const t = S.prod.phone;

/** PS-25: the two things a supervisor does among the machines, under the thumb. Only phones show it. */
export function PhoneTabs() {
  return (
    <nav className="pt-tabs" aria-label={S.prod.nav.board}>
      <NavLink to="/production" end>
        <IconLayoutKanban size={22} aria-hidden /> {t.stages}
      </NavLink>
      <NavLink to="/production/output">
        <IconNeedleThread size={22} aria-hidden /> {t.record}
      </NavLink>
    </nav>
  );
}
