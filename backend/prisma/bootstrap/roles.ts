import type { PrismaClient } from '@prisma/client';
import Redis from 'ioredis';
import { PERMISSION_KEYS, TECHNICAL_KEYS, type PermissionKey } from '../../src/common/permissions';

export interface RoleDef {
  code: string;
  nameAr: string;
  nameEn: string;
  keys: readonly PermissionKey[];
}

export const ROLE_DEFS: readonly RoleDef[] = [
  { code: 'super_admin', nameAr: 'مدير النظام', nameEn: 'System Admin', keys: PERMISSION_KEYS },
  {
    code: 'owner',
    nameAr: 'المالك',
    nameEn: 'Owner',
    keys: PERMISSION_KEYS.filter((k) => !TECHNICAL_KEYS.includes(k)),
  },
  {
    code: 'purchasing_sales',
    nameAr: 'المشتريات والمبيعات',
    nameEn: 'Purchasing and Sales',
    keys: [
      'stock.view',
      'rolls.view',
      'prices.view',
      'receipts.price',
      'receipts.pay',
      'parties.manage',
      'reports.view',
      'export.excel',
      'imports.run',
    ],
  },
  {
    code: 'warehouse_manager',
    nameAr: 'مدير المخازن',
    nameEn: 'Warehouse Manager',
    keys: [
      'stock.view',
      'rolls.view',
      'rolls.mark_remnant',
      'stock.opening_balance',
      'stock.reclassify',
      'labels.print',
      'receipts.create',
      'receipts.confirm',
      'finished.receive',
      'finished.issue',
      'series.reconcile',
      'series.manage',
      'fabric_orders.manage',
      'fabric.issue',
      'fabric.return_from_cutting',
      'supplier_returns.create',
      'transfers.create',
      'transfers.send',
      'transfers.receive',
      'counts.create',
      'rolls.set_length',
      'customer_returns.create',
      'scrap.create',
      'outwork.dispatch',
      'outwork.receive',
      'customer_materials.manage',
      'production.view',
      'production.move',
      'production.output',
      'production.setup',
      'production.reverse',
      'items.add',
      'items.edit_location',
      'export.excel',
      'imports.run',
    ],
  },
  {
    code: 'storekeeper',
    nameAr: 'أمين المخزن',
    nameEn: 'Storekeeper',
    keys: [
      'stock.view',
      'rolls.view',
      'receipts.create',
      'finished.receive',
      'finished.issue',
      'series.view',
      'fabric.issue',
      'fabric.return_from_cutting',
      'transfers.create',
      'transfers.send',
      'transfers.receive',
      'supplier_returns.create',
      'counts.create',
      'rolls.set_length',
      'customer_returns.create',
      'scrap.create',
      'items.add',
    ],
  },
  {
    code: 'production_supervisor',
    nameAr: 'مشرف تشغيل',
    nameEn: 'Production Supervisor',
    keys: ['production.view', 'production.move', 'production.output'],
  },
  {
    code: 'accountant',
    nameAr: 'الحسابات',
    nameEn: 'Accountant',
    keys: [
      'stock.view',
      'rolls.view',
      'prices.view',
      'invoices.view',
      'price_list.view',
      'customer_returns.view',
      'scrap.view',
      'reports.view',
      'export.excel',
      'audit.view',
      'wages.view',
      'wages.advance',
      'wages.pay',
    ],
  },
  {
    code: 'invoicing',
    nameAr: 'الفوترة',
    nameEn: 'Invoicing',
    keys: [
      'stock.view',
      'prices.view',
      'orders.create',
      'orders.close',
      'finished.view',
      'fabric_sales.view',
      'customer_returns.view',
      'sales.invoice',
      'prices.set',
      'delivery_note.print',
      'reports.view',
      'export.excel',
    ],
  },
];

/**
 * Default keys added to a system role AFTER it first existed. Each is granted once (tracked in the
 * `seed.roleKeysApplied` setting), so an admin who later removes it is not overridden by a re-seed.
 */
const LATER_DEFAULTS: Record<string, readonly PermissionKey[]> = {
  owner: [
    'rolls.set_length',
    'customer_returns.create',
    'customer_returns.approve',
    'customer_returns.view',
    'scrap.create',
    'scrap.approve',
    'scrap.view',
    'supplier_accounts.view',
    'supplier_accounts.pay',
    'customer_accounts.view',
    'customer_accounts.pay',
    'production.view',
    'production.move',
    'production.output',
    'production.setup',
    'production.reverse',
    'production.correct',
    'items.add',
    'items.complete',
    'wages.view',
    'wages.advance',
    'wages.pay',
    'wages.prices',
  ],
  purchasing_sales: ['imports.run'],
  warehouse_manager: [
    'stock.opening_balance',
    'stock.reclassify',
    'labels.print',
    'finished.receive',
    'finished.issue',
    'series.reconcile',
    'series.manage',
    'fabric_orders.manage',
    'fabric.issue',
    'fabric.return_from_cutting',
    'supplier_returns.create',
    'imports.run',
    'rolls.set_length',
    'customer_returns.create',
    'scrap.create',
    'production.view',
    'production.move',
    'production.output',
    'production.setup',
    'production.reverse',
    'items.add',
  ],
  storekeeper: [
    'items.add',
    'finished.receive',
    'finished.issue',
    'fabric.issue',
    'fabric.return_from_cutting',
    'transfers.create',
    'transfers.send',
    'transfers.receive',
    'supplier_returns.create',
    'series.view',
    'rolls.set_length',
    'customer_returns.create',
    'scrap.create',
  ],
  accountant: [
    'invoices.view',
    'price_list.view',
    'customer_returns.view',
    'scrap.view',
    'supplier_accounts.view',
    'supplier_accounts.pay',
    'customer_accounts.view',
    'customer_accounts.pay',
    'wages.view',
    'wages.advance',
    'wages.pay',
  ],
  invoicing: [
    'finished.view',
    'fabric_sales.view',
    'customer_returns.view',
    'supplier_accounts.view',
    'supplier_accounts.pay',
    'customer_accounts.view',
    'customer_accounts.pay',
  ],
};

/**
 * Creates the system roles. `super_admin` always holds every catalog key (new keys reach it
 * on every run). Other roles get their documented defaults only when first created, so keys an
 * admin later adds or removes are never overwritten by a re-seed.
 */
export async function seedRoles(prisma: PrismaClient): Promise<void> {
  for (const def of ROLE_DEFS) {
    const existing = await prisma.role.findUnique({ where: { code: def.code } });
    const role = existing
      ? await prisma.role.update({
          where: { id: existing.id },
          data: { nameAr: def.nameAr, nameEn: def.nameEn, isSystem: true },
        })
      : await prisma.role.create({
          data: { code: def.code, nameAr: def.nameAr, nameEn: def.nameEn, isSystem: true },
        });
    if (existing && def.code !== 'super_admin') continue;
    await prisma.rolePermission.createMany({
      data: def.keys.map((permissionKey) => ({ roleId: role.id, permissionKey })),
      skipDuplicates: true,
    });
  }
  await grantNewKeys(prisma);
}

/**
 * For a running system (`pnpm db:grants`): creates the system roles it does not have yet, with their default keys. A
 * role that exists is not touched, not even its name. Returns the codes it created.
 */
export async function createMissingRoles(prisma: PrismaClient): Promise<string[]> {
  const have = new Set((await prisma.role.findMany({ select: { code: true } })).map((r) => r.code));
  const missing = ROLE_DEFS.filter((d) => !have.has(d.code));
  for (const def of missing)
    await prisma.role.create({
      data: {
        code: def.code,
        nameAr: def.nameAr,
        nameEn: def.nameEn,
        isSystem: true,
        rolePermissions: { create: def.keys.map((permissionKey) => ({ permissionKey })) },
      },
    });
  return missing.map((d) => d.code);
}

/**
 * Gives existing roles the keys added since they were created: every catalog key to `super_admin`, and
 * LATER_DEFAULTS to the others, each once. It only adds, so it is safe to run again (`pnpm db:grants`).
 * Returns what was added, as `role:key`.
 */
export async function grantNewKeys(prisma: PrismaClient): Promise<string[]> {
  const added: string[] = [];
  const give = async (role: { id: string; code: string }, permissionKey: string) => {
    const { count } = await prisma.rolePermission.createMany({
      data: [{ roleId: role.id, permissionKey }],
      skipDuplicates: true,
    });
    if (count) added.push(`${role.code}:${permissionKey}`);
  };
  const admin = await prisma.role.findUnique({ where: { code: 'super_admin' } });
  if (admin) for (const key of PERMISSION_KEYS) await give(admin, key);

  const marker = await prisma.setting.findUnique({ where: { key: 'seed.roleKeysApplied' } });
  const applied = new Set<string>(Array.isArray(marker?.value) ? (marker!.value as string[]) : []);
  const rolesWithNewGrants = new Set<string>();
  for (const [roleCode, keys] of Object.entries(LATER_DEFAULTS)) {
    const role = await prisma.role.findUnique({ where: { code: roleCode } });
    for (const key of keys) {
      const id = `${roleCode}:${key}`;
      if (applied.has(id) || !role) continue;
      await give(role, key);
      applied.add(id);
      rolesWithNewGrants.add(role.id);
    }
  }
  await prisma.setting.upsert({
    where: { key: 'seed.roleKeysApplied' },
    update: { value: [...applied] },
    create: { key: 'seed.roleKeysApplied', value: [...applied] },
  });

  // A LATER_DEFAULTS grant changes what a user is allowed to do right away, but PermissionService
  // caches resolved permissions in Redis (up to 10 minutes) — without this, a re-seed on a running
  // system would silently leave already-cached users on their stale, pre-grant permission set.
  if (rolesWithNewGrants.size > 0 && process.env.REDIS_URL) {
    const userIds = await prisma.userRole.findMany({
      where: { roleId: { in: [...rolesWithNewGrants] } },
      select: { userId: true },
    });
    if (userIds.length > 0) {
      const redis = new Redis(process.env.REDIS_URL, {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
      });
      try {
        await redis.connect();
        await redis.del(...new Set(userIds.map((u) => `perm:${u.userId}`)));
      } catch {
        /* best-effort: a stale cache self-heals within MAX_TTL_SECONDS anyway */
      } finally {
        redis.disconnect();
      }
    }
  }
  return added;
}
