import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, mergeMap } from 'rxjs';
import {
  IS_PUBLIC,
  MASK_RAW_PRICES,
  PRICE_FIELDS,
  RAW_PRICE_COLUMNS,
} from '../../common/decorators';
import { RequestContext } from '../../common/request-context';
import { PermissionService } from './permission.service';
import type { RequiredScope } from './resolver';

/**
 * Removes every @PriceField() property from the response unless the user holds `prices.view`
 * in the scope of the object that carries it (its `warehouseId` / `factoryId`, else any scope).
 * Controllers marked @MaskRawPrices() get the same treatment on plain database records.
 * The values are deleted server-side: they are never sent, not even hidden.
 */
@Injectable()
export class PriceMaskInterceptor implements NestInterceptor {
  constructor(
    private readonly perms: PermissionService,
    private readonly ctx: RequestContext,
    private readonly reflector: Reflector,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    if (
      this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
        context.getHandler(),
        context.getClass(),
      ])
    ) {
      return next.handle();
    }
    const raw = !!this.reflector.getAllAndOverride<boolean>(MASK_RAW_PRICES, [
      context.getHandler(),
      context.getClass(),
    ]);
    return next
      .handle()
      .pipe(mergeMap(async (body) => (await this.mask(body, new WeakSet(), raw, {})) ?? body));
  }

  private async mask(
    value: unknown,
    seen: WeakSet<object>,
    raw: boolean,
    parent: RequiredScope,
  ): Promise<unknown> {
    if (!value || typeof value !== 'object' || seen.has(value)) return value;
    seen.add(value);
    if (Array.isArray(value)) {
      for (const v of value) await this.mask(v, seen, raw, parent);
      return value;
    }
    const obj = value as Record<string, unknown>;
    const fields: string[] | undefined = Reflect.getMetadata(PRICE_FIELDS, obj.constructor);
    if (fields?.length && !(await this.canSeePrices(scopeOf(obj)))) {
      for (const f of fields) delete obj[f];
    }
    // A line carries no factory of its own: it takes the one of its document.
    const own = scopeOf(obj);
    const scope = own.factoryId || own.warehouseId ? own : parent;
    if (raw && obj.constructor === Object) {
      const priced = RAW_PRICE_COLUMNS.filter((f) => f in obj);
      if (priced.length && !(await this.canSeePrices(scope))) for (const f of priced) delete obj[f];
    }
    for (const v of Object.values(obj)) await this.mask(v, seen, raw, scope);
    return obj;
  }

  private async canSeePrices(scope: RequiredScope): Promise<boolean> {
    const userId = this.ctx.userId;
    return !!userId && !!(await this.perms.can(userId, 'prices.view', scope));
  }
}

const scopeOf = (obj: Record<string, unknown>): RequiredScope => ({
  factoryId: typeof obj.factoryId === 'string' ? obj.factoryId : undefined,
  warehouseId: typeof obj.warehouseId === 'string' ? obj.warehouseId : undefined,
});
