import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, mergeMap } from 'rxjs';
import { IS_PUBLIC, PRICE_FIELDS } from '../../common/decorators';
import { RequestContext } from '../../common/request-context';
import { PermissionService } from './permission.service';

/**
 * Removes every @PriceField() property from the response unless the user holds `prices.view`
 * in the scope of the object that carries it (its `warehouseId` / `factoryId`, else any scope).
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
    return next
      .handle()
      .pipe(mergeMap(async (body) => (await this.mask(body, new WeakSet())) ?? body));
  }

  private async mask(value: unknown, seen: WeakSet<object>): Promise<unknown> {
    if (!value || typeof value !== 'object' || seen.has(value)) return value;
    seen.add(value);
    if (Array.isArray(value)) {
      for (const v of value) await this.mask(v, seen);
      return value;
    }
    const obj = value as Record<string, unknown>;
    const fields: string[] | undefined = Reflect.getMetadata(PRICE_FIELDS, obj.constructor);
    if (fields?.length && !(await this.canSeePrices(obj))) {
      for (const f of fields) delete obj[f];
    }
    for (const v of Object.values(obj)) await this.mask(v, seen);
    return obj;
  }

  private async canSeePrices(obj: Record<string, unknown>): Promise<boolean> {
    const userId = this.ctx.userId;
    if (!userId) return false;
    const scope = {
      factoryId: typeof obj.factoryId === 'string' ? obj.factoryId : undefined,
      warehouseId: typeof obj.warehouseId === 'string' ? obj.warehouseId : undefined,
    };
    return !!(await this.perms.can(userId, 'prices.view', scope));
  }
}
