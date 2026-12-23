import type { ScopeRef } from './resolver';

/** What a list may show: everything, or only these factories and (single) warehouses. */
export type VisibleScope =
  | 'ALL'
  | {
      /** Whole factories. */
      factoryIds: string[];
      /** Single warehouses, on top of the whole factories. */
      warehouseIds: string[];
      /** The factories those single warehouses belong to, for records that have no warehouse (series). */
      warehouseFactoryIds: string[];
    };

/** The union of the grants, inside one factory when given; null when nothing is left. */
export function narrowScope(scopes: readonly ScopeRef[], factoryId?: string): VisibleScope | null {
  if (scopes.some((s) => s.type === 'ALL'))
    return factoryId
      ? { factoryIds: [factoryId], warehouseIds: [], warehouseFactoryIds: [] }
      : 'ALL';
  const mine = factoryId ? scopes.filter((s) => s.factoryId === factoryId) : scopes;
  if (mine.length === 0) return null;
  const ids = (xs: (string | undefined)[]) => [...new Set(xs.filter((x): x is string => !!x))];
  const single = mine.filter((s) => s.type === 'WAREHOUSE');
  return {
    factoryIds: ids(mine.filter((s) => s.type === 'FACTORY').map((s) => s.factoryId)),
    warehouseIds: ids(single.map((s) => s.warehouseId)),
    warehouseFactoryIds: ids(single.map((s) => s.factoryId)),
  };
}

/** Documents of the scope: by their factory, or by their own warehouse. */
export const documentsIn = (v: VisibleScope) =>
  v === 'ALL'
    ? {}
    : { OR: [{ factoryId: { in: v.factoryIds } }, { warehouseId: { in: v.warehouseIds } }] };

/** Records that belong to a factory only: a warehouse grant shows those of its factory. */
export const factoryRecordsIn = (v: VisibleScope) =>
  v === 'ALL' ? {} : { factoryId: { in: [...v.factoryIds, ...v.warehouseFactoryIds] } };
