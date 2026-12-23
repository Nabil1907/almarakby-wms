import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useLang } from '../lib/lang';
import { pickName } from '../lib/name';

export interface CatalogModule {
  key: string;
  labelAr: string;
  labelEn?: string | null;
  permissions: { key: string; module: string; nameAr: string; nameEn?: string | null }[];
}

/** The permission catalog from the API (Arabic names, grouped by module). */
export function usePermissionCatalog() {
  const q = useQuery({
    queryKey: ['meta', 'permissions'],
    queryFn: () => api<{ modules: CatalogModule[] }>('/meta/permissions'),
    staleTime: Infinity,
  });
  const lang = useLang();
  const modules = q.data?.modules ?? [];
  const names = Object.fromEntries(
    modules.flatMap((m) => m.permissions.map((p) => [p.key, pickName(p, lang)])),
  );
  return { ...q, modules, nameOf: (key: string) => names[key] ?? key };
}

export interface RoleOption {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
}

export function useRoleOptions() {
  return useQuery({
    queryKey: ['meta', 'roles'],
    queryFn: () => api<RoleOption[]>('/meta/roles'),
    staleTime: 30_000,
  });
}
