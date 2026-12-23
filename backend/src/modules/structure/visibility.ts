import type { PermissionSnapshot } from '../rbac/permission.service';

/** Which factories and warehouses a user can see: the union of every scope they hold any key in. */
export interface Visibility {
  all: boolean;
  factoryIds: Set<string>;
  warehouseIds: Set<string>;
}

export function visibilityOf(snapshot: PermissionSnapshot): Visibility {
  const v: Visibility = { all: false, factoryIds: new Set(), warehouseIds: new Set() };
  for (const perm of Object.values(snapshot.permissions)) {
    for (const s of perm.scopes) {
      if (s.type === 'ALL') v.all = true;
      else if (s.type === 'FACTORY' && s.factoryId) v.factoryIds.add(s.factoryId);
      else if (s.type === 'WAREHOUSE' && s.warehouseId) v.warehouseIds.add(s.warehouseId);
    }
  }
  return v;
}

export const canSeeWarehouse = (v: Visibility, w: { id: string; factoryId: string }) =>
  v.all || v.factoryIds.has(w.factoryId) || v.warehouseIds.has(w.id);

/** Like `visibilityOf`, but only for the scopes of the given permission keys (e.g. `rolls.view`). */
export function visibilityOfKeys(snapshot: PermissionSnapshot, keys: readonly string[]): Visibility {
  const v: Visibility = { all: false, factoryIds: new Set(), warehouseIds: new Set() };
  for (const key of keys) {
    for (const s of snapshot.permissions[key]?.scopes ?? []) {
      if (s.type === 'ALL') v.all = true;
      else if (s.type === 'FACTORY' && s.factoryId) v.factoryIds.add(s.factoryId);
      else if (s.type === 'WAREHOUSE' && s.warehouseId) v.warehouseIds.add(s.warehouseId);
    }
  }
  return v;
}
