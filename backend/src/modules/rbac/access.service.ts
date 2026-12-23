import { ForbiddenException, Injectable } from '@nestjs/common';
import type { PermissionKey } from '../../common/permissions';
import { RequestContext } from '../../common/request-context';
import { AuditService } from '../audit/audit.service';
import { FORBIDDEN_BODY } from './permission.guard';
import { PermissionService } from './permission.service';
import type { RequiredScope } from './resolver';
import { narrowScope, type VisibleScope } from './visible-scope';

/**
 * For endpoints whose scope is only known after loading the record (`PATCH /warehouses/:id`
 * needs the warehouse's factory). The route carries `@Authenticated()`; this does the real check,
 * and a refusal is audited exactly like a guard refusal.
 */
@Injectable()
export class AccessService {
  constructor(
    private readonly perms: PermissionService,
    private readonly audit: AuditService,
    private readonly ctx: RequestContext,
  ) {}

  /** Holds ANY of the keys in the scope, or 403. Returns the key that allowed it. */
  async requireAny(keys: PermissionKey[], scope?: RequiredScope): Promise<PermissionKey> {
    const userId = this.ctx.userId;
    if (userId) {
      for (const key of keys) {
        if (await this.perms.can(userId, key, scope)) return key;
      }
    }
    return this.deny(keys[0], scope);
  }

  /**
   * For lists: which factories and warehouses the user may see through ANY of the keys, narrowed to
   * one factory when asked. 403 when that leaves nothing.
   */
  async visible(keys: PermissionKey[], factoryId?: string): Promise<VisibleScope> {
    const userId = this.ctx.userId;
    if (userId) {
      const { permissions } = await this.perms.snapshot(userId);
      const seen = narrowScope(
        keys.flatMap((k) => permissions[k]?.scopes ?? []),
        factoryId,
      );
      if (seen) return seen;
    }
    return this.deny(keys[0], { factoryId });
  }

  private async deny(key: PermissionKey, scope?: RequiredScope): Promise<never> {
    await this.audit.recordStandaloneSafe({
      action: key,
      entityType: 'endpoint',
      factoryId: scope?.factoryId ?? null,
      result: 'DENIED',
      reason: scope?.warehouseId
        ? `permission denied (warehouse ${scope.warehouseId})`
        : 'permission denied',
    });
    throw new ForbiddenException(FORBIDDEN_BODY);
  }

  async require(key: PermissionKey, scope?: RequiredScope): Promise<void> {
    await this.requireAny([key], scope);
  }

  async has(key: PermissionKey, scope?: RequiredScope): Promise<boolean> {
    const userId = this.ctx.userId;
    return !!userId && !!(await this.perms.can(userId, key, scope));
  }

  /** The key held with scope ALL (company-wide actions such as a company-wide minimum level). */
  async requireAllScope(key: PermissionKey): Promise<void> {
    const userId = this.ctx.userId;
    if (userId) {
      const snap = await this.perms.snapshot(userId);
      if (snap.permissions[key]?.scopes.some((s) => s.type === 'ALL')) return;
    }
    await this.audit.recordStandaloneSafe({
      action: key,
      entityType: 'endpoint',
      result: 'DENIED',
      reason: 'permission denied (company-wide scope)',
    });
    throw new ForbiddenException(FORBIDDEN_BODY);
  }
}
