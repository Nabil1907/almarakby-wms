import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { RequirePermission } from '../../common/decorators';
import {
  AssignRoleDto,
  CreateUserDto,
  ListUsersDto,
  ResetPasswordDto,
  UpdateUserDto,
} from './users.dto';
import { UsersService } from './users.service';

const Uuid = () => Param('id', ParseUUIDPipe);

@ApiTags('users')
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @RequirePermission('users.manage')
  list(@Query() q: ListUsersDto) {
    return this.users.list(q);
  }

  @Post()
  @RequirePermission('users.manage')
  create(@Body() dto: CreateUserDto) {
    return this.users.create(dto);
  }

  @Get(':id')
  @RequirePermission('users.manage')
  get(@Uuid() id: string) {
    return this.users.get(id);
  }

  @Patch(':id')
  @RequirePermission('users.manage')
  update(@Uuid() id: string, @Body() dto: UpdateUserDto) {
    return this.users.update(id, dto);
  }

  @Post(':id/activate')
  @HttpCode(200)
  @RequirePermission('users.manage')
  activate(@Uuid() id: string) {
    return this.users.setActive(id, true);
  }

  @Post(':id/deactivate')
  @HttpCode(200)
  @RequirePermission('users.manage')
  deactivate(@Uuid() id: string) {
    return this.users.setActive(id, false);
  }

  @Post(':id/reset-password')
  @HttpCode(204)
  @RequirePermission('users.manage')
  resetPassword(@Uuid() id: string, @Body() dto: ResetPasswordDto) {
    return this.users.resetPassword(id, dto);
  }

  @Post(':id/revoke-sessions')
  @HttpCode(200)
  @RequirePermission('users.manage')
  revokeSessions(@Uuid() id: string) {
    return this.users.revokeSessions(id);
  }

  @Post(':id/roles')
  @RequirePermission('users.manage')
  assignRole(@Uuid() id: string, @Body() dto: AssignRoleDto) {
    return this.users.assignRole(id, dto);
  }

  @Delete(':id/roles/:userRoleId')
  @HttpCode(204)
  @RequirePermission('users.manage')
  removeRole(@Uuid() id: string, @Param('userRoleId', ParseUUIDPipe) userRoleId: string) {
    return this.users.removeRole(id, userRoleId);
  }
}
