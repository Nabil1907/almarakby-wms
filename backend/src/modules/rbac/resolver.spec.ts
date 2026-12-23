import { PERMISSION_KEYS } from '../../common/permissions';
import { findGrant, resolvePermissions, type ResolveInput, type ScopeType } from './resolver';

const NOW = new Date('2026-06-01T12:00:00Z');
const F1 = 'f1';
const F2 = 'f2';
const factories = [{ id: F1 }, { id: F2 }];
const warehouses = [
  { id: 'w1a', factoryId: F1 },
  { id: 'w1b', factoryId: F1 },
  { id: 'w2a', factoryId: F2 },
];
const whFactory = Object.fromEntries(warehouses.map((w) => [w.id, w.factoryId]));

const role = (keys: string[], isActive = true) => ({
  id: 'r1',
  code: 'warehouse_manager',
  nameAr: 'مدير المخازن',
  nameEn: 'Warehouse Manager',
  isActive,
  permissionKeys: keys,
});
const userRole = (
  keys: string[],
  scopeType: ScopeType,
  factoryId: string | null = null,
  warehouseId: string | null = null,
) => ({ scopeType, factoryId, warehouseId, role: role(keys) });

const ov = (
  o: Partial<ResolveInput['overrides'][number]> & {
    permissionKey: string;
    effect: 'ALLOW' | 'DENY';
  },
) => ({
  id: 'o1',
  scopeType: 'ALL' as ScopeType,
  factoryId: null,
  warehouseId: null,
  validFrom: new Date('2026-05-01T00:00:00Z'),
  validTo: null,
  revokedAt: null,
  reason: 'test',
  delegationId: null,
  delegationFrom: null,
  ...o,
});

function run(partial: Partial<ResolveInput>) {
  return resolvePermissions({
    user: { isSuperAdmin: false },
    now: NOW,
    catalog: PERMISSION_KEYS,
    factories,
    warehouses,
    userRoles: [],
    overrides: [],
    ...partial,
  });
}
const scopesOf = (r: ReturnType<typeof run>, key: string) =>
  (r[key]?.scopes ?? []).map((s) => `${s.type}:${s.factoryId ?? ''}:${s.warehouseId ?? ''}`).sort();

describe('resolvePermissions: role grants by scope type', () => {
  it.each([
    ['ALL', null, null, ['ALL::']],
    ['FACTORY', F1, null, [`FACTORY:${F1}:`]],
    ['WAREHOUSE', null, 'w1a', [`WAREHOUSE:${F1}:w1a`]],
  ] as const)('%s', (scopeType, factoryId, warehouseId, expected) => {
    const r = run({ userRoles: [userRole(['stock.view'], scopeType, factoryId, warehouseId)] });
    expect(scopesOf(r, 'stock.view')).toEqual([...expected]);
    expect(r['sales.create']).toBeUndefined();
  });

  it('ignores inactive roles', () => {
    const r = run({
      userRoles: [{ ...userRole(['stock.view'], 'ALL'), role: role(['stock.view'], false) }],
    });
    expect(r['stock.view']).toBeUndefined();
  });
});

describe('resolvePermissions: DENY always wins', () => {
  const base = [userRole(['stock.view'], 'FACTORY', F1)];

  it('beats a role grant (same scope)', () => {
    const r = run({
      userRoles: base,
      overrides: [
        ov({ permissionKey: 'stock.view', effect: 'DENY', scopeType: 'FACTORY', factoryId: F1 }),
      ],
    });
    expect(r['stock.view'].scopes).toEqual([]);
    expect(r['stock.view'].denies).toHaveLength(1);
  });

  it('beats an ALLOW override too, whatever the order', () => {
    const overrides = [
      ov({ id: 'a', permissionKey: 'series.reconcile', effect: 'DENY' }),
      ov({ id: 'b', permissionKey: 'series.reconcile', effect: 'ALLOW' }),
    ];
    expect(run({ overrides })['series.reconcile'].scopes).toEqual([]);
    expect(run({ overrides: [...overrides].reverse() })['series.reconcile'].scopes).toEqual([]);
  });

  it('a factory DENY removes the key from that factory’s warehouses', () => {
    const r = run({
      userRoles: [
        userRole(['stock.view'], 'WAREHOUSE', null, 'w1a'),
        userRole(['stock.view'], 'WAREHOUSE', null, 'w2a'),
      ],
      overrides: [
        ov({ permissionKey: 'stock.view', effect: 'DENY', scopeType: 'FACTORY', factoryId: F1 }),
      ],
    });
    expect(scopesOf(r, 'stock.view')).toEqual([`WAREHOUSE:${F2}:w2a`]);
  });

  it('ALL grant minus a factory DENY leaves the other factories', () => {
    const r = run({
      userRoles: [userRole(['stock.view'], 'ALL')],
      overrides: [
        ov({ permissionKey: 'stock.view', effect: 'DENY', scopeType: 'FACTORY', factoryId: F1 }),
      ],
    });
    expect(scopesOf(r, 'stock.view')).toEqual([`FACTORY:${F2}:`]);
  });

  it('FACTORY grant minus a warehouse DENY leaves the factory’s other warehouses', () => {
    const r = run({
      userRoles: base,
      overrides: [
        ov({
          permissionKey: 'stock.view',
          effect: 'DENY',
          scopeType: 'WAREHOUSE',
          warehouseId: 'w1a',
        }),
      ],
    });
    expect(scopesOf(r, 'stock.view')).toEqual([`WAREHOUSE:${F1}:w1b`]);
  });

  it('a DENY in another factory changes nothing', () => {
    const r = run({
      userRoles: base,
      overrides: [
        ov({ permissionKey: 'stock.view', effect: 'DENY', scopeType: 'FACTORY', factoryId: F2 }),
      ],
    });
    expect(scopesOf(r, 'stock.view')).toEqual([`FACTORY:${F1}:`]);
  });
});

describe('resolvePermissions: override time windows', () => {
  const allow = (o: Partial<ReturnType<typeof ov>>) =>
    ov({ permissionKey: 'series.reconcile', effect: 'ALLOW', ...o });
  it.each([
    [
      'active window',
      { validFrom: new Date('2026-05-01Z'), validTo: new Date('2026-07-01Z') },
      true,
    ],
    ['no end date', { validTo: null }, true],
    ['before validFrom', { validFrom: new Date('2026-06-02Z') }, false],
    ['after validTo', { validTo: new Date('2026-05-31Z') }, false],
    ['validTo is exclusive', { validTo: NOW }, false],
    ['validFrom is inclusive', { validFrom: NOW }, true],
    ['revoked', { revokedAt: new Date('2026-05-20Z') }, false],
  ] as const)('%s', (_name, patch, granted) => {
    const r = run({ overrides: [allow(patch)] });
    expect(!!r['series.reconcile']?.scopes.length).toBe(granted);
  });

  it('an inactive DENY has no effect', () => {
    const r = run({
      userRoles: [userRole(['stock.view'], 'ALL')],
      overrides: [
        ov({ permissionKey: 'stock.view', effect: 'DENY', validTo: new Date('2026-05-31Z') }),
      ],
    });
    expect(scopesOf(r, 'stock.view')).toEqual(['ALL::']);
  });
});

describe('resolvePermissions: super admin and delegation', () => {
  it('super admin holds every key in ALL and cannot be denied', () => {
    const r = run({
      user: { isSuperAdmin: true },
      overrides: [ov({ permissionKey: 'stock.view', effect: 'DENY' })],
    });
    expect(Object.keys(r).sort()).toEqual([...PERMISSION_KEYS].sort());
    expect(scopesOf(r, 'stock.view')).toEqual(['ALL::']);
    expect(r['stock.view'].denies).toEqual([]);
  });

  const delegated = ov({
    id: 'od',
    permissionKey: 'series.reconcile',
    effect: 'ALLOW',
    delegationId: 'd1',
    delegationFrom: { id: 'u0', fullNameAr: 'الحاج أحمد', fullNameEn: 'Hajj Ahmed' },
    validTo: new Date('2026-06-02Z'),
  });

  it('marks a grant that exists only through a delegation', () => {
    const r = run({ overrides: [delegated] });
    expect(r['series.reconcile'].viaDelegation).toBe(true);
    expect(r['series.reconcile'].scopes[0].sources[0]).toMatchObject({
      kind: 'delegation',
      fromUserName: 'الحاج أحمد',
      fromUserNameEn: 'Hajj Ahmed',
    });
  });

  it('is not via delegation when a role grants the same key and scope', () => {
    const r = run({ userRoles: [userRole(['series.reconcile'], 'ALL')], overrides: [delegated] });
    expect(r['series.reconcile'].viaDelegation).toBe(false);
    expect(r['series.reconcile'].scopes[0].sources.map((s) => s.kind).sort()).toEqual([
      'delegation',
      'role',
    ]);
  });

  it('a plain ALLOW override is not a delegation', () => {
    const r = run({ overrides: [ov({ permissionKey: 'series.reconcile', effect: 'ALLOW' })] });
    expect(r['series.reconcile'].viaDelegation).toBe(false);
  });
});

describe('findGrant', () => {
  const r = run({
    userRoles: [
      userRole(['stock.view'], 'FACTORY', F1),
      userRole(['stock.view'], 'WAREHOUSE', null, 'w2a'),
    ],
  });
  const p = r['stock.view'];
  it.each([
    ['no scope = any scope', undefined, true],
    ['own factory', { factoryId: F1 }, true],
    ['warehouse of own factory (factory looked up)', { warehouseId: 'w1b' }, true],
    ['other factory', { factoryId: F2 }, false],
    ['the one warehouse granted', { warehouseId: 'w2a' }, true],
    ['factory-level need when only a warehouse is granted in F2', { factoryId: F2 }, false],
  ] as const)('%s', (_n, scope, ok) => {
    expect(!!findGrant(p, scope, whFactory)).toBe(ok);
  });

  it('prefers a non-delegation grant', () => {
    const both = run({
      userRoles: [userRole(['series.reconcile'], 'FACTORY', F1)],
      overrides: [ov({ permissionKey: 'series.reconcile', effect: 'ALLOW', delegationId: 'd' })],
    });
    expect(findGrant(both['series.reconcile'], { factoryId: F1 }, whFactory)?.viaDelegation).toBe(
      false,
    );
    expect(findGrant(both['series.reconcile'], { factoryId: F2 }, whFactory)?.viaDelegation).toBe(
      true,
    );
  });
});
