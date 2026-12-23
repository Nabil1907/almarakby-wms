import { Global, Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR, DiscoveryModule } from '@nestjs/core';
import { AccessService } from './access.service';
import { BootCheck } from './boot-check';
import { DelegationsService } from './delegations.service';
import { RbacDemoController } from './demo.controller';
import { OverridesService } from './overrides.service';
import { PermissionGuard } from './permission.guard';
import { PermissionService } from './permission.service';
import { PriceMaskInterceptor } from './price-mask.interceptor';
import {
  DelegationsController,
  OverridesController,
  RolesController,
} from './rbac-admin.controller';
import { RolesService } from './roles.service';

const demo = process.env.NODE_ENV !== 'production' ? [RbacDemoController] : [];

@Global()
@Module({
  imports: [DiscoveryModule],
  controllers: [RolesController, OverridesController, DelegationsController, ...demo],
  providers: [
    PermissionService,
    AccessService,
    RolesService,
    OverridesService,
    DelegationsService,
    BootCheck,
    { provide: APP_GUARD, useClass: PermissionGuard },
    { provide: APP_INTERCEPTOR, useClass: PriceMaskInterceptor },
  ],
  exports: [PermissionService, AccessService],
})
export class RbacModule {}
