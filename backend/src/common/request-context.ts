import { Global, Injectable, Module } from '@nestjs/common';
import { ClsService, type ClsStore } from 'nestjs-cls';
import type { Request } from 'express';
import type { ScopeEntry } from '../modules/rbac/resolver';

/** Values kept in AsyncLocalStorage for the current request. */
export interface AppClsStore extends ClsStore {
  userId?: string;
  isSuperAdmin?: boolean;
  viaDelegation?: boolean;
  ip?: string;
  userAgent?: string;
  requestId?: string;
}

export interface AuthUser {
  id: string;
  username: string;
  isSuperAdmin: boolean;
  mustChangePassword: boolean;
  sessionId: string;
}

/** Express request with what our middleware / guard attach. */
export type AppRequest = Request & {
  id?: string;
  user?: AuthUser;
  /** The permission grant that allowed this request (see PermissionGuard). */
  grant?: ScopeEntry;
};

/** Typed read access to the request context, so services never pass these by hand. */
@Injectable()
export class RequestContext {
  constructor(private readonly cls: ClsService<AppClsStore>) {}

  private get<K extends keyof AppClsStore>(key: K): AppClsStore[K] | undefined {
    return this.cls.isActive() ? (this.cls.get(key) as AppClsStore[K] | undefined) : undefined;
  }

  get userId() {
    return this.get('userId');
  }
  get isSuperAdmin() {
    return this.get('isSuperAdmin') ?? false;
  }
  get viaDelegation() {
    return this.get('viaDelegation') ?? false;
  }
  get ip() {
    return this.get('ip');
  }
  get userAgent() {
    return this.get('userAgent');
  }
  get requestId() {
    return this.get('requestId');
  }

  set(values: Partial<AppClsStore>): void {
    if (!this.cls.isActive()) return;
    for (const [k, v] of Object.entries(values)) this.cls.set(k as keyof AppClsStore, v as never);
  }

  /** The acting user, or throws (for code that must only run authenticated). */
  requireUserId(): string {
    const id = this.userId;
    if (!id) throw new Error('No authenticated user in request context');
    return id;
  }
}

@Global()
@Module({ providers: [RequestContext], exports: [RequestContext] })
export class RequestContextModule {}
