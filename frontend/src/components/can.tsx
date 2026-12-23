import type { ReactNode } from 'react';
import { usePermission, type NeededScope } from '../lib/permissions';

/**
 * Renders its children only when the user holds `perm` (in `scope`, if given).
 * <Can perm="sales.approve" scope={{ factoryId }}>…</Can>
 */
export function Can({
  perm,
  scope,
  fallback = null,
  children,
}: {
  perm: string;
  scope?: NeededScope;
  fallback?: ReactNode;
  children: ReactNode;
}) {
  return usePermission(perm, scope) ? <>{children}</> : <>{fallback}</>;
}
