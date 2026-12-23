import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import {
  IS_AUTHENTICATED,
  IS_PUBLIC,
  IS_SUPER_ADMIN_ONLY,
  REQUIRE_PERMISSION,
} from '../../common/decorators';

const MARKERS = [IS_PUBLIC, IS_AUTHENTICATED, IS_SUPER_ADMIN_ONLY, REQUIRE_PERMISSION];

/**
 * Fails the boot when a controller route has none of @RequirePermission, @Public, @Authenticated
 * or @SuperAdminOnly (on the method or the class): no endpoint can be left open by mistake.
 */
@Injectable()
export class BootCheck implements OnApplicationBootstrap {
  constructor(
    private readonly discovery: DiscoveryService,
    private readonly scanner: MetadataScanner,
    private readonly reflector: Reflector,
  ) {}

  onApplicationBootstrap(): void {
    const unprotected: string[] = [];
    for (const wrapper of this.discovery.getControllers()) {
      const { instance, metatype } = wrapper;
      if (!instance || !metatype) continue;
      const proto = Object.getPrototypeOf(instance) as object;
      for (const name of this.scanner.getAllMethodNames(proto)) {
        const handler = (proto as Record<string, unknown>)[name] as (...a: unknown[]) => unknown;
        const isRoute =
          Reflect.hasMetadata('path', handler) && Reflect.hasMetadata('method', handler);
        if (!isRoute) continue;
        const protectedByDecorator = MARKERS.some(
          (m) => !!this.reflector.getAllAndOverride(m, [handler, metatype]),
        );
        if (!protectedByDecorator) unprotected.push(`${metatype.name}.${name}`);
      }
    }
    if (unprotected.length) {
      throw new Error(
        `Unprotected endpoints (add @RequirePermission, @Authenticated, @SuperAdminOnly or @Public):\n  - ${unprotected.join('\n  - ')}`,
      );
    }
  }
}
