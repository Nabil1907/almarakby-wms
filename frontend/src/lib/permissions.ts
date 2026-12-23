import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { useAuth } from './auth-store';

export interface MyScope {
  type: 'ALL' | 'FACTORY' | 'WAREHOUSE';
  factoryId?: string;
  warehouseId?: string;
}

export interface MyPermission {
  key: string;
  scopes: MyScope[];
  viaDelegation: boolean;
}

export interface NeededScope {
  factoryId?: string | null;
  warehouseId?: string | null;
}

export interface ScopesMeta {
  factories: { id: string; code: string; nameAr: string; nameEn: string }[];
  warehouses: { id: string; code: string; nameAr: string; nameEn: string; factoryId: string }[];
}

export const PERMISSIONS_QUERY_KEY = ['me', 'permissions'] as const;
export const SCOPES_QUERY_KEY = ['meta', 'scopes'] as const;

/**
 * Same matching rules as the server (findGrant): no scope = any scope; ALL covers everything;
 * FACTORY covers that factory and its warehouses; WAREHOUSE only that warehouse.
 * The server enforces; this only decides what to show.
 */
export function allows(
  permissions: MyPermission[] | undefined,
  key: string,
  needed?: NeededScope,
  warehouseFactory: Record<string, string> = {},
): boolean {
  const entry = permissions?.find((p) => p.key === key);
  if (!entry || entry.scopes.length === 0) return false;
  const factoryId =
    needed?.factoryId ?? (needed?.warehouseId ? warehouseFactory[needed.warehouseId] : undefined);
  const warehouseId = needed?.warehouseId ?? undefined;
  if (!factoryId && !warehouseId) return true;
  return entry.scopes.some((s) => {
    if (s.type === 'ALL') return true;
    if (s.type === 'FACTORY') return s.factoryId === factoryId;
    return !!warehouseId && s.warehouseId === warehouseId;
  });
}

/**
 * The logged-in user's permissions. Refetched whenever the window regains focus, so a
 * permission revoked by an admin disappears from the UI without a logout.
 */
export function usePermissions() {
  const { status, user } = useAuth();
  return useQuery({
    queryKey: PERMISSIONS_QUERY_KEY,
    queryFn: () => api<MyPermission[]>('/me/permissions'),
    enabled: status === 'authenticated' && !user?.mustChangePassword,
    staleTime: 0,
    refetchOnWindowFocus: 'always',
    refetchInterval: 60_000,
  });
}

export function useScopes() {
  const { status } = useAuth();
  return useQuery({
    queryKey: SCOPES_QUERY_KEY,
    queryFn: () => api<ScopesMeta>('/meta/scopes'),
    enabled: status === 'authenticated',
    staleTime: Infinity,
  });
}

function useWarehouseFactory(): Record<string, string> {
  const { data } = useScopes();
  return Object.fromEntries((data?.warehouses ?? []).map((w) => [w.id, w.factoryId]));
}

/** False while permissions are still loading. */
export function usePermission(key: string, scope?: NeededScope): boolean {
  const { data } = usePermissions();
  const whFactory = useWarehouseFactory();
  return allows(data, key, scope, whFactory);
}

/** True when the user holds at least one of the keys, in the scope when one is given. */
export function useAnyPermission(keys: readonly string[], scope?: NeededScope): boolean {
  const { data } = usePermissions();
  const whFactory = useWarehouseFactory();
  return keys.some((k) => allows(data, k, scope, whFactory));
}
