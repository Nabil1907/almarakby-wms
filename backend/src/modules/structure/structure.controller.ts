import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';
import { Authenticated, RequirePermission, SuperAdminOnly } from '../../common/decorators';
import {
  CreateFactoryDto,
  CreateLocationDto,
  CreateWarehouseDto,
  UpdateFactoryDto,
  UpdateLocationDto,
  UpdateWarehouseDto,
} from './structure.dto';
import { StructureService } from './structure.service';

class TreeQuery {
  @IsOptional() @IsEnum(['true', 'false', 'all']) active?: 'true' | 'false' | 'all';
}

@ApiTags('structure')
@Controller()
export class StructureController {
  constructor(private readonly structure: StructureService) {}

  /** Any logged-in user; the service filters to the caller's scopes. */
  @Get('structure/tree')
  @Authenticated()
  tree(@Query() q: TreeQuery) {
    return this.structure.tree(q.active);
  }

  @Post('factories')
  @SuperAdminOnly()
  createFactory(@Body() dto: CreateFactoryDto) {
    return this.structure.createFactory(dto);
  }

  @Patch('factories/:id')
  @RequirePermission('warehouses.manage', { scope: (req) => ({ factoryId: req.params.id as string }) })
  updateFactory(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateFactoryDto) {
    return this.structure.updateFactory(id, dto);
  }

  @Post('factories/:id/deactivate')
  @HttpCode(200)
  @RequirePermission('warehouses.manage', { scope: (req) => ({ factoryId: req.params.id as string }) })
  deactivateFactory(@Param('id', ParseUUIDPipe) id: string) {
    return this.structure.setFactoryActive(id, false);
  }

  @Post('factories/:id/activate')
  @HttpCode(200)
  @RequirePermission('warehouses.manage', { scope: (req) => ({ factoryId: req.params.id as string }) })
  activateFactory(@Param('id', ParseUUIDPipe) id: string) {
    return this.structure.setFactoryActive(id, true);
  }

  @Post('warehouses')
  @RequirePermission('warehouses.manage', {
    scope: (req) => ({ factoryId: (req.body as { factoryId?: string })?.factoryId }),
  })
  createWarehouse(@Body() dto: CreateWarehouseDto) {
    return this.structure.createWarehouse(dto);
  }

  // Scope is the warehouse's factory, known only after loading it: the service checks it.
  @Patch('warehouses/:id')
  @RequirePermission('warehouses.manage')
  updateWarehouse(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateWarehouseDto) {
    return this.structure.updateWarehouse(id, dto);
  }

  @Post('warehouses/:id/deactivate')
  @HttpCode(200)
  @RequirePermission('warehouses.manage')
  deactivateWarehouse(@Param('id', ParseUUIDPipe) id: string) {
    return this.structure.setWarehouseActive(id, false);
  }

  @Post('warehouses/:id/activate')
  @HttpCode(200)
  @RequirePermission('warehouses.manage')
  activateWarehouse(@Param('id', ParseUUIDPipe) id: string) {
    return this.structure.setWarehouseActive(id, true);
  }

  // `warehouses.manage` OR `items.edit_location`: the service checks both (route needs a marker).
  @Post('locations')
  @Authenticated()
  createLocation(@Body() dto: CreateLocationDto) {
    return this.structure.createLocation(dto);
  }

  @Patch('locations/:id')
  @Authenticated()
  updateLocation(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateLocationDto) {
    return this.structure.updateLocation(id, dto);
  }

  @Post('locations/:id/deactivate')
  @HttpCode(200)
  @Authenticated()
  deactivateLocation(@Param('id', ParseUUIDPipe) id: string) {
    return this.structure.setLocationActive(id, false);
  }

  @Post('locations/:id/activate')
  @HttpCode(200)
  @Authenticated()
  activateLocation(@Param('id', ParseUUIDPipe) id: string) {
    return this.structure.setLocationActive(id, true);
  }
}
