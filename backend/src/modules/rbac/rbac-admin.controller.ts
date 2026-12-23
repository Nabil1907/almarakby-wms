import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Patch,
  Query,
  Req,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';
import { RequirePermission } from '../../common/decorators';
import type { AppRequest } from '../../common/request-context';
import { DelegationsService } from './delegations.service';
import { OverridesService, type OverrideStatus } from './overrides.service';
import {
  CloneRoleDto,
  CreateDelegationDto,
  CreateOverrideDto,
  CreateRoleDto,
  SetRolePermissionsDto,
  UpdateRoleDto,
} from './rbac.dto';
import { RolesService } from './roles.service';

class OverrideStatusQuery {
  @IsOptional() @IsEnum(['active', 'upcoming', 'expired', 'revoked']) status?: OverrideStatus;
}

@ApiTags('roles')
@Controller('roles')
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get()
  @RequirePermission('roles.manage')
  list() {
    return this.roles.list();
  }

  @Post()
  @RequirePermission('roles.manage')
  create(@Body() dto: CreateRoleDto) {
    return this.roles.create(dto);
  }

  @Patch(':id')
  @RequirePermission('roles.manage')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateRoleDto) {
    return this.roles.update(id, dto);
  }

  @Post(':id/clone')
  @RequirePermission('roles.manage')
  clone(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CloneRoleDto) {
    return this.roles.clone(id, dto);
  }

  @Put(':id/permissions')
  @RequirePermission('roles.manage')
  setPermissions(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SetRolePermissionsDto) {
    return this.roles.setPermissions(id, dto.keys);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('roles.manage')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.roles.remove(id);
  }
}

@ApiTags('permissions')
@Controller()
export class OverridesController {
  constructor(private readonly overrides: OverridesService) {}

  @Get('users/:id/overrides')
  @RequirePermission('permissions.grant')
  list(@Param('id', ParseUUIDPipe) id: string, @Query() q: OverrideStatusQuery) {
    return this.overrides.list(id, q.status);
  }

  @Post('users/:id/overrides')
  @RequirePermission('permissions.grant')
  create(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateOverrideDto) {
    return this.overrides.create(id, dto);
  }

  @Post('overrides/:id/revoke')
  @HttpCode(200)
  @RequirePermission('permissions.grant')
  revoke(@Param('id', ParseUUIDPipe) id: string) {
    return this.overrides.revoke(id);
  }

  @Get('users/:id/effective-permissions')
  @RequirePermission('permissions.grant')
  effective(@Param('id', ParseUUIDPipe) id: string) {
    return this.overrides.effective(id);
  }
}

@ApiTags('delegations')
@Controller('delegations')
export class DelegationsController {
  constructor(private readonly delegations: DelegationsService) {}

  @Get()
  @RequirePermission('permissions.grant')
  list() {
    return this.delegations.list();
  }

  /** Who a delegation can be addressed to: active users other than me and the owner. */
  @Get('candidates')
  @RequirePermission('permissions.grant')
  candidates(@Req() req: AppRequest) {
    return this.delegations.candidates(req.user!.id);
  }

  @Post()
  @RequirePermission('permissions.grant')
  create(@Body() dto: CreateDelegationDto) {
    return this.delegations.create(dto);
  }

  @Post(':id/revoke')
  @HttpCode(200)
  @RequirePermission('permissions.grant')
  revoke(@Param('id', ParseUUIDPipe) id: string) {
    return this.delegations.revoke(id);
  }
}
