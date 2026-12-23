import { S } from '../i18n';
import { ADMIN_NAV, ADMIN_ENTRY_PERMS, OPS_NAV } from '../lib/nav';
import { useMyTasks } from '../lib/receipts';
import { taskBadges } from '../lib/tasks';
import { Shell } from './shell';

export function OperationsLayout() {
  const { data: tasks } = useMyTasks();
  return (
    <Shell
      nav={OPS_NAV}
      badges={taskBadges(tasks)}
      switchTo={{ label: S.nav.admin, to: '/admin', perms: ADMIN_ENTRY_PERMS }}
    />
  );
}

export function AdminLayout() {
  return (
    <Shell
      nav={ADMIN_NAV}
      sub={S.ds.adminSub}
      switchTo={{ label: S.nav.operations, to: '/', perms: [] }}
    />
  );
}
