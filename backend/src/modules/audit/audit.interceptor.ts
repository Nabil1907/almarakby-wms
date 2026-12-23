import {
  CallHandler,
  ExecutionContext,
  HttpException,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, catchError, from, mergeMap, throwError } from 'rxjs';
import { IS_PUBLIC, REQUIRE_PERMISSION, type PermissionRequirement } from '../../common/decorators';
import type { AppRequest } from '../../common/request-context';
import { AuditService } from './audit.service';

/**
 * Records every request that ends in an error or a 403 from inside a handler, so failed attempts
 * leave a trace even when the service never got to write its own row.
 * (403s thrown by the permission guard are audited by the guard itself, 401s are not audited.)
 */
@Injectable()
export class AuditErrorInterceptor implements NestInterceptor {
  constructor(
    private readonly audit: AuditService,
    private readonly reflector: Reflector,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return next.handle();

    return next.handle().pipe(
      catchError((err: unknown) => {
        const status = err instanceof HttpException ? err.getStatus() : 500;
        if (status === 401) return throwError(() => err);
        const req = context.switchToHttp().getRequest<AppRequest>();
        const requirement = this.reflector.getAllAndOverride<PermissionRequirement | undefined>(
          REQUIRE_PERMISSION,
          targets,
        );
        const message = err instanceof Error ? err.message : String(err);
        return from(
          this.audit.recordStandaloneSafe({
            action: requirement?.key ?? 'http.error',
            entityType: 'endpoint',
            entityId: `${req.method} ${req.route?.path ?? req.path}`,
            result: status === 403 ? 'DENIED' : 'FAILED',
            reason: `${status}: ${message}`.slice(0, 500),
          }),
        ).pipe(mergeMap(() => throwError(() => err)));
      }),
    );
  }
}
