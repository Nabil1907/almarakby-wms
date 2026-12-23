import { Injectable, Logger } from '@nestjs/common';
import { PERMISSION_KEYS } from '../../common/permissions';
import { TransactionManager } from '../../prisma/transaction-manager';
import { RedisService } from '../../redis/redis.service';
import {
  findGrant,
  resolvePermissions,
  type RequiredScope,
  type ResolvedPermissions,
  type ScopeEntry,
} from './resolver';

const MAX_TTL_SECONDS = 600;

export interface PermissionSnapshot {
  permissions: ResolvedPermissions;
  /** warehouseId → factoryId, so a warehouse-only scope can be matched against factory grants. */
  warehouseFactory: Record<string, string>;
}

export const permKey = (userId: string) => `perm:${userId}`;

@Injectable()
export class PermissionService {
  private readonly logger = new Logger(PermissionService.name);

  constructor(
    private readonly tx: TransactionManager,
    private readonly redis: RedisService,
  ) {}

  /** Effective permissions of a user: per key, the scopes where it is held and where from. */
  async resolve(userId: string): Promise<ResolvedPermissions> {
    return (await this.snapshot(userId)).permissions;
  }

  async snapshot(userId: string): Promise<PermissionSnapshot> {
    const cached = await this.readCache(userId);
    if (cached) return cached;
    const { snapshot, ttl } = await this.compute(userId);
    await this.writeCache(userId, snapshot, ttl);
    return snapshot;
  }

  /** The grant that allows `key` in `scope` (any scope when omitted), or null. */
  async can(userId: string, key: string, scope?: RequiredScope): Promise<ScopeEntry | null> {
    const s = await this.snapshot(userId);
    return findGrant(s.permissions[key], scope, s.warehouseFactory);
  }

  async invalidate(...userIds: string[]): Promise<void> {
    if (userIds.length === 0) return;
    try {
      await this.redis.client.del(...userIds.map(permKey));
    } catch (e) {
      this.logger.warn(`Could not clear permission cache: ${(e as Error).message}`);
    }
  }

  async invalidateRole(roleId: string): Promise<void> {
    const rows = await this.tx.client.userRole.findMany({
      where: { roleId },
      select: { userId: true },
    });
    await this.invalidate(...new Set(rows.map((r) => r.userId)));
  }

  /** After a structure change (factories / warehouses): every cached resolution is stale. */
  async invalidateAll(): Promise<void> {
    try {
      const keys = await this.redis.client.keys('perm:*');
      if (keys.length) await this.redis.client.del(...keys);
    } catch (e) {
      this.logger.warn(`Could not clear permission cache: ${(e as Error).message}`);
    }
  }

  private async compute(userId: string): Promise<{ snapshot: PermissionSnapshot; ttl: number }> {
    const now = new Date();
    const [user, factories, warehouses, overrides] = await Promise.all([
      this.tx.client.user.findUnique({
        where: { id: userId },
        select: {
          isSuperAdmin: true,
          userRoles: {
            select: {
              scopeType: true,
              factoryId: true,
              warehouseId: true,
              role: {
                select: {
                  id: true,
                  code: true,
                  nameAr: true,
                  nameEn: true,
                  isActive: true,
                  rolePermissions: { select: { permissionKey: true } },
                },
              },
            },
          },
        },
      }),
      this.tx.client.factory.findMany({ where: { isActive: true }, select: { id: true } }),
      this.tx.client.warehouse.findMany({
        where: { isActive: true },
        select: { id: true, factoryId: true },
      }),
      this.tx.client.userPermissionOverride.findMany({
        where: { userId, revokedAt: null, OR: [{ validTo: null }, { validTo: { gt: now } }] },
        include: {
          delegation: {
            select: { fromUser: { select: { id: true, fullNameAr: true, fullNameEn: true } } },
          },
        },
      }),
    ]);

    const permissions = user
      ? resolvePermissions({
          user,
          now,
          catalog: PERMISSION_KEYS,
          factories,
          warehouses,
          userRoles: user.userRoles.map((ur) => ({
            scopeType: ur.scopeType,
            factoryId: ur.factoryId,
            warehouseId: ur.warehouseId,
            role: {
              id: ur.role.id,
              code: ur.role.code,
              nameAr: ur.role.nameAr,
              nameEn: ur.role.nameEn,
              isActive: ur.role.isActive,
              permissionKeys: ur.role.rolePermissions.map((rp) => rp.permissionKey),
            },
          })),
          overrides: overrides.map((o) => ({
            id: o.id,
            permissionKey: o.permissionKey,
            effect: o.effect,
            scopeType: o.scopeType,
            factoryId: o.factoryId,
            warehouseId: o.warehouseId,
            validFrom: o.validFrom,
            validTo: o.validTo,
            revokedAt: o.revokedAt,
            reason: o.reason,
            delegationId: o.delegationId,
            delegationFrom: o.delegation?.fromUser ?? null,
          })),
        })
      : {};

    // The cache must expire exactly when an override starts or ends, so no job is needed.
    const boundaries = overrides
      .flatMap((o) => [o.validFrom, o.validTo])
      .filter((d): d is Date => !!d && d > now);
    const nextBoundary = boundaries.length
      ? Math.min(...boundaries.map((d) => d.getTime()))
      : Infinity;
    const ttl = Math.max(
      1,
      Math.min(MAX_TTL_SECONDS, Math.ceil((nextBoundary - now.getTime()) / 1000)),
    );

    return {
      snapshot: {
        permissions,
        warehouseFactory: Object.fromEntries(warehouses.map((w) => [w.id, w.factoryId])),
      },
      ttl,
    };
  }

  private async readCache(userId: string): Promise<PermissionSnapshot | null> {
    try {
      const raw = await this.redis.client.get(permKey(userId));
      return raw ? (JSON.parse(raw) as PermissionSnapshot) : null;
    } catch {
      return null; // Redis down: fall back to the database
    }
  }

  private async writeCache(
    userId: string,
    snapshot: PermissionSnapshot,
    ttl: number,
  ): Promise<void> {
    try {
      await this.redis.client.set(permKey(userId), JSON.stringify(snapshot), 'EX', ttl);
    } catch {
      /* cache is optional */
    }
  }
}
