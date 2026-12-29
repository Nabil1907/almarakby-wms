import { S } from '../i18n';
import { ADMIN_ENTRY_PERMS, ADMIN_NAV, ADMIN_SECTIONS, OPS_NAV, OPS_SECTIONS } from '../lib/nav';
import { useMyTasks } from '../lib/receipts';
import { taskBadges } from '../lib/tasks';
import { Shell } from './shell';

export function OperationsLayout() {
  const { data: tasks } = useMyTasks();
  return (
    <Shell
      nav={OPS_NAV}
      sections={OPS_SECTIONS}
      badges={taskBadges(tasks)}
      switchTo={{
        label: S.nav.admin,
        short: S.menu.admin,
        to: '/admin',
        perms: ADMIN_ENTRY_PERMS,
      }}
    />
  );
}

export function AdminLayout() {
  return (
    <Shell
      nav={ADMIN_NAV}
      sections={ADMIN_SECTIONS}
      sub={S.ds.adminSub}
      switchTo={{ label: S.nav.operations, short: S.menu.operations, to: '/', perms: [] }}
    />
  );
}
