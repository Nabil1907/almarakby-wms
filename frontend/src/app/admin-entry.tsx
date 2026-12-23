import { Navigate } from 'react-router-dom';
import { PageLoader } from '../components/ui';
import { allows, usePermissions } from '../lib/permissions';
import { ForbiddenPage } from './guards';

const ORDER: [string, string][] = [
  ['users.manage', '/admin/users'],
  ['roles.manage', '/admin/roles'],
  ['permissions.grant', '/admin/delegations'],
  ['audit.view', '/admin/audit'],
  ['warehouses.manage', '/admin/structure'],
  ['items.manage', '/admin/items'],
  ['parties.manage', '/admin/parties'],
  ['settings.manage', '/admin/settings'],
  ['prices.set', '/admin/prices'],
  ['price_list.view', '/admin/prices'],
];

/** /admin lands on the first screen the user may open, or on the 403 page. */
export function AdminUsersEntry() {
  const { data, isLoading } = usePermissions();
  if (isLoading) return <PageLoader />;
  const first = ORDER.find(([perm]) => allows(data, perm));
  return first ? <Navigate to={first[1]} replace /> : <ForbiddenPage />;
}
