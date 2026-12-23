import type { Prisma } from '@prisma/client';
import Decimal from 'decimal.js';
import { formatDocNo } from '../../common/document-number';
import type { PermissionService } from '../rbac/permission.service';
import { findGrant } from '../rbac/resolver';
import { canSeeWarehouse, visibilityOfKeys } from '../structure/visibility';

export const itemInclude = { base: { include: { category: true, stockUnit: true } } } as const;
export type ItemWithBase = Prisma.ItemGetPayload<{ include: typeof itemInclude }>;

const names = (o: { nameAr: string; nameEn: string }) => ({ nameAr: o.nameAr, nameEn: o.nameEn });

/** An item as every stock response shows it: both names, the colour, the unit. The server never picks a language. */
export function itemRef(i: ItemWithBase) {
  return {
    id: i.id,
    code: i.code,
    nameAr: i.base.nameAr,
    nameEn: i.base.nameEn,
    variantNameAr: i.variantNameAr,
    variantNameEn: i.variantNameEn,
    colorHex: i.colorHex,
    baseId: i.baseId,
    baseCode: i.base.code,
    origin: i.base.origin,
    category: {
      id: i.base.category.id,
      code: i.base.category.code,
      ...names(i.base.category),
      trackingMode: i.base.category.trackingMode,
    },
    unit: { id: i.base.stockUnit.id, code: i.base.stockUnit.code, ...names(i.base.stockUnit) },
  };
}

export interface ScopedWarehouse {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  kind: string;
  factoryId: string;
  isActive: boolean;
  liveFrom: Date | null;
  factory: { id: string; code: string; nameAr: string; nameEn: string };
}

export interface ScopeContext {
  /** Warehouses the user may see for the given keys. */
  visible: ScopedWarehouse[];
  byId: Map<string, ScopedWarehouse>;
  /** Warehouses whose values the user may see (`prices.view`). */
  priced: Set<string>;
}

/** The warehouses the caller reaches with any of `keys`, and where they may also see prices. */
export async function loadScope(
  prisma: Prisma.TransactionClient,
  perms: PermissionService,
  userId: string,
  keys: readonly string[],
): Promise<ScopeContext> {
  const snap = await perms.snapshot(userId);
  const vis = visibilityOfKeys(snap, keys);
  const all = await prisma.warehouse.findMany({
    select: {
      id: true,
      code: true,
      nameAr: true,
      nameEn: true,
      kind: true,
      factoryId: true,
      isActive: true,
      liveFrom: true,
      factory: { select: { id: true, code: true, nameAr: true, nameEn: true } },
    },
    orderBy: { code: 'asc' },
  });
  const visible = all.filter((w) => canSeeWarehouse(vis, w)) as ScopedWarehouse[];
  const priced = new Set(
    visible
      .filter((w) =>
        findGrant(
          snap.permissions['prices.view'],
          { warehouseId: w.id, factoryId: w.factoryId },
          snap.warehouseFactory,
        ),
      )
      .map((w) => w.id),
  );
  return { visible, byId: new Map(visible.map((w) => [w.id, w])), priced };
}

export const warehouseRef = (w: ScopedWarehouse) => ({
  id: w.id,
  code: w.code,
  nameAr: w.nameAr,
  nameEn: w.nameEn,
  kind: w.kind,
  factoryId: w.factoryId,
});

/** `F1-R-26/4`; null for a draft (its number is a temporary negative). */
export function docNoOf(
  doc: {
    type: string;
    year: number;
    number: number;
    status: string;
    factory?: { code: string } | null;
  },
  factoryCode?: string,
): string | null {
  if (doc.status === 'DRAFT' || doc.number <= 0) return null;
  const code = factoryCode ?? doc.factory?.code;
  return code ? formatDocNo(code, doc.type as never, doc.year, doc.number) : null;
}

export const sum = (xs: Decimal[]) => xs.reduce((a, b) => a.plus(b), new Decimal(0));
export const money = (d: Decimal) => d.toFixed(2);
export const qty3 = (d: Decimal | { toString(): string }) => new Decimal(d.toString()).toFixed(3);
export const D = (v: { toString(): string } | null | undefined) =>
  new Decimal(v ? v.toString() : 0);

export const userRef = (
  u: { id: string; fullNameAr: string; fullNameEn: string } | null | undefined,
) => (u ? { id: u.id, fullNameAr: u.fullNameAr, fullNameEn: u.fullNameEn } : null);
