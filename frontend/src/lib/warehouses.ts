import { useTree } from './master-data';

/** The stores fabric and accessories live in. */
export const MATERIAL_KINDS = ['FABRIC', 'LINING', 'ACCESSORY', 'CUSTOMER_MATERIAL'];

/** The warehouse behind an id, with its kind and factory, out of those the user reaches. */
export function useWarehouse(id: string) {
  const { data } = useTree('true');
  return (data?.factories ?? []).flatMap((f) => f.warehouses).find((w) => w.id === id);
}
