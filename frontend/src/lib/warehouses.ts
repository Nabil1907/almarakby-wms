import type { FilterDef } from '../components/filter-toolbar';
import { S } from '../i18n';
import { useTree } from './master-data';
import { useName } from './name';

export interface Store {
  id: string;
  factoryId: string;
  kind?: string;
  nameAr: string;
  nameEn?: string | null;
}

/** A store inside its factory: its kind is enough, unless the factory has two of that kind. */
export function useStoreName() {
  const name = useName();
  const kinds = S.md.kinds as Record<string, string>;
  return (s: Store, among: Store[]) =>
    s.kind && kinds[s.kind] && among.filter((x) => x.kind === s.kind).length === 1
      ? kinds[s.kind]
      : name(s);
}

/** The two filters of a list: the factory, then its stores. Another factory lets go of the store chosen before. */
export function useStoreFilters(get: (key: string) => string): FilterDef[] {
  const { data } = useTree('true');
  const name = useName();
  const storeName = useStoreName();
  const factories = data?.factories ?? [];
  const storeId = get('warehouseId');
  // A link may name only the store.
  const ofStore = factories.find((f) => f.warehouses.some((w) => w.id === storeId))?.id;
  const one = factories.length === 1 ? factories[0].id : get('factoryId') || (ofStore ?? '');
  const here = factories.find((f) => f.id === one)?.warehouses ?? [];
  return [
    ...(factories.length === 1
      ? []
      : [
          {
            key: 'factoryId',
            label: S.stk.factory,
            allLabel: S.stk.allFactories,
            options: factories.map((f) => ({ value: f.id, label: name(f) })),
            clears: ['warehouseId'],
            implied: ofStore,
          },
        ]),
    {
      key: 'warehouseId',
      label: S.stk.warehouse,
      allLabel: one ? S.stk.allWarehouses : S.md.pickers.factoryFirst,
      options: here.map((w) => ({ value: w.id, label: storeName(w, here) })),
      disabled: !one,
    },
  ];
}

/** The stores fabric and accessories live in. */
export const MATERIAL_KINDS = ['FABRIC', 'LINING', 'ACCESSORY', 'CUSTOMER_MATERIAL'];

/** The warehouse behind an id, with its kind and factory, out of those the user reaches. */
export function useWarehouse(id: string) {
  const { data } = useTree('true');
  return (data?.factories ?? []).flatMap((f) => f.warehouses).find((w) => w.id === id);
}
