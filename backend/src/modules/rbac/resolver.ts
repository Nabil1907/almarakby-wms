/**
 * Pure permission resolver (no I/O) — table-tested in resolver.spec.ts.
 *
 * Rules: super admin holds everything in ALL. Otherwise role grants + active ALLOW overrides,
 * minus active DENY overrides. DENY always wins and removes the key in its scope and in
 * everything inside that scope (an ALL grant is split into the factories/warehouses left over).
 */
import type { PermissionKey } from '../../common/permissions';

export type ScopeType = 'ALL' | 'FACTORY' | 'WAREHOUSE';

export interface ScopeRef {
  type: ScopeType;
  factoryId?: string;
  warehouseId?: string;
}

export type GrantSourceKind = 'superadmin' | 'role' | 'override' | 'delegation';

export interface GrantSource {
  kind: GrantSourceKind;
  roleId?: string;
  roleCode?: string;
  roleNameAr?: string;
  roleNameEn?: string;
  overrideId?: string;
  validTo?: string | null;
  delegationId?: string;
  fromUserId?: string;
  fromUserName?: string;
  fromUserNameEn?: string;
}

export interface ScopeEntry extends ScopeRef {
  sources: GrantSource[];
  /** True when every source of this grant is a delegation. */
  viaDelegation: boolean;
}

export interface DenyEntry extends ScopeRef {
  overrideId: string;
  validTo: string | null;
  reason: string;
}

export interface ResolvedPermission {
  key: string;
  scopes: ScopeEntry[];
  denies: DenyEntry[];
  viaDelegation: boolean;
}

export type ResolvedPermissions = Record<string, ResolvedPermission>;

export interface ResolveInput {
  user: { isSuperAdmin: boolean };
  now: Date;
  /** Every key of the catalog (what a super admin holds). */
  catalog: readonly string[];
  factories: { id: string }[];
  warehouses: { id: string; factoryId: string }[];
  userRoles: {
    scopeType: ScopeType;
    factoryId: string | null;
    warehouseId: string | null;
    role: { id: string; code: string; nameAr: string; nameEn: string; isActive: boolean; permissionKeys: string[] };
  }[];
  overrides: {
    id: string;
    permissionKey: string;
    effect: 'ALLOW' | 'DENY';
    scopeType: ScopeType;
    factoryId: string | null;
    warehouseId: string | null;
    validFrom: Date;
    validTo: Date | null;
    revokedAt: Date | null;
    reason: string;
    delegationId: string | null;
    delegationFrom?: { id: string; fullNameAr: string; fullNameEn: string } | null;
  }[];
}

interface Grant {
  scope: ScopeRef;
  source: GrantSource;
}

export function overrideIsActive(
  o: { validFrom: Date; validTo: Date | null; revokedAt: Date | null },
  now: Date,
): boolean {
  return !o.revokedAt && o.validFrom <= now && (o.validTo === null || now < o.validTo);
}

export function scopeKey(s: ScopeRef): string {
  return `${s.type}|${s.factoryId ?? ''}|${s.warehouseId ?? ''}`;
}

export function resolvePermissions(input: ResolveInput): ResolvedPermissions {
  const whFactory = new Map(input.warehouses.map((w) => [w.id, w.factoryId]));
  const result: ResolvedPermissions = {};

  if (input.user.isSuperAdmin) {
    for (const key of input.catalog) {
      result[key] = {
        key,
        scopes: [{ type: 'ALL', sources: [{ kind: 'superadmin' }], viaDelegation: false }],
        denies: [],
        viaDelegation: false,
      };
    }
    return result;
  }

  const grants = new Map<string, Grant[]>();
  const denies = new Map<string, DenyEntry[]>();
  const push = <T>(m: Map<string, T[]>, k: string, v: T) => m.set(k, [...(m.get(k) ?? []), v]);

  const normalize = (
    type: ScopeType,
    factoryId: string | null,
    warehouseId: string | null,
  ): ScopeRef | null => {
    if (type === 'ALL') return { type };
    if (type === 'FACTORY') return factoryId ? { type, factoryId } : null;
    const f = warehouseId ? whFactory.get(warehouseId) : undefined;
    return warehouseId && f ? { type, factoryId: f, warehouseId } : null;
  };

  for (const ur of input.userRoles) {
    if (!ur.role.isActive) continue;
    const scope = normalize(ur.scopeType, ur.factoryId, ur.warehouseId);
    if (!scope) continue;
    for (const key of ur.role.permissionKeys) {
      push(grants, key, {
        scope,
        source: {
          kind: 'role',
          roleId: ur.role.id,
          roleCode: ur.role.code,
          roleNameAr: ur.role.nameAr,
          roleNameEn: ur.role.nameEn,
        },
      });
    }
  }

  for (const o of input.overrides) {
    if (!overrideIsActive(o, input.now)) continue;
    const scope = normalize(o.scopeType, o.factoryId, o.warehouseId);
    if (!scope) continue;
    if (o.effect === 'DENY') {
      push(denies, o.permissionKey, {
        ...scope,
        overrideId: o.id,
        validTo: o.validTo?.toISOString() ?? null,
        reason: o.reason,
      });
    } else {
      push(grants, o.permissionKey, {
        scope,
        source: o.delegationId
          ? {
              kind: 'delegation',
              overrideId: o.id,
              delegationId: o.delegationId,
              validTo: o.validTo?.toISOString() ?? null,
              fromUserId: o.delegationFrom?.id,
              fromUserName: o.delegationFrom?.fullNameAr,
              fromUserNameEn: o.delegationFrom?.fullNameEn,
            }
          : { kind: 'override', overrideId: o.id, validTo: o.validTo?.toISOString() ?? null },
      });
    }
  }

  const factoryIds = input.factories.map((f) => f.id);
  const warehousesOf = (factoryId: string) =>
    input.warehouses.filter((w) => w.factoryId === factoryId).map((w) => w.id);
  const factoryOf = (s: ScopeRef) =>
    s.factoryId ?? (s.warehouseId ? whFactory.get(s.warehouseId) : undefined);

  /** Does `outer` cover everything in `inner`? */
  const covers = (outer: ScopeRef, inner: ScopeRef): boolean => {
    if (outer.type === 'ALL') return true;
    if (outer.type === 'FACTORY')
      return inner.type !== 'ALL' && factoryOf(inner) === outer.factoryId;
    return inner.type === 'WAREHOUSE' && inner.warehouseId === outer.warehouseId;
  };

  /** Removes `deny` from `grant`; returns what is left of it. */
  const subtract = (grant: ScopeRef, deny: ScopeRef): ScopeRef[] => {
    if (covers(deny, grant)) return [];
    if (!covers(grant, deny)) return [grant];
    const factory = (id: string): ScopeRef => ({ type: 'FACTORY', factoryId: id });
    const warehouse = (id: string, f: string): ScopeRef => ({
      type: 'WAREHOUSE',
      factoryId: f,
      warehouseId: id,
    });
    if (grant.type === 'ALL') {
      if (deny.type === 'FACTORY')
        return factoryIds.filter((f) => f !== deny.factoryId).map(factory);
      const f = factoryOf(deny)!;
      return [
        ...factoryIds.filter((x) => x !== f).map(factory),
        ...warehousesOf(f)
          .filter((w) => w !== deny.warehouseId)
          .map((w) => warehouse(w, f)),
      ];
    }
    // FACTORY grant minus a WAREHOUSE deny inside it
    const f = grant.factoryId!;
    return warehousesOf(f)
      .filter((w) => w !== deny.warehouseId)
      .map((w) => warehouse(w, f));
  };

  for (const key of input.catalog) {
    const keyDenies = denies.get(key) ?? [];
    const merged = new Map<string, ScopeEntry>();
    for (const g of grants.get(key) ?? []) {
      let pieces: ScopeRef[] = [g.scope];
      for (const d of keyDenies) pieces = pieces.flatMap((p) => subtract(p, d));
      for (const p of pieces) {
        const k = scopeKey(p);
        const entry = merged.get(k) ?? { ...p, sources: [], viaDelegation: false };
        entry.sources.push(g.source);
        merged.set(k, entry);
      }
    }
    const scopes = [...merged.values()].map((e) => ({
      ...e,
      viaDelegation: e.sources.every((s) => s.kind === 'delegation'),
    }));
    if (scopes.length === 0 && keyDenies.length === 0) continue;
    result[key] = {
      key,
      scopes,
      denies: keyDenies,
      viaDelegation: scopes.length > 0 && scopes.every((s) => s.viaDelegation),
    };
  }
  return result;
}

export interface RequiredScope {
  factoryId?: string | null;
  warehouseId?: string | null;
}

/**
 * Finds the grant that allows an action in `required` (no scope = any scope will do).
 * A grant that is not a delegation is preferred, so `viaDelegation` is only true when
 * the delegation is what made the action possible.
 */
export function findGrant(
  resolved: ResolvedPermission | undefined,
  required: RequiredScope | undefined,
  warehouseFactory: Record<string, string>,
): ScopeEntry | null {
  if (!resolved || resolved.scopes.length === 0) return null;
  const factoryId =
    required?.factoryId ??
    (required?.warehouseId ? warehouseFactory[required.warehouseId] : undefined);
  const warehouseId = required?.warehouseId ?? undefined;
  const matches = resolved.scopes.filter((s) => {
    if (!factoryId && !warehouseId) return true;
    if (s.type === 'ALL') return true;
    if (s.type === 'FACTORY') return s.factoryId === factoryId;
    return !!warehouseId && s.warehouseId === warehouseId;
  });
  return matches.find((s) => !s.viaDelegation) ?? matches[0] ?? null;
}

export type { PermissionKey };
