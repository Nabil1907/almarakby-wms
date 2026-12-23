import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { RequirePermission } from '../../common/decorators';
import { DesignListQuery, ResolveDesignDto, UpdateDesignDto } from './designs.dto';
import { DesignsService } from './designs.service';

@ApiTags('designs')
@Controller('designs')
export class DesignsController {
  constructor(private readonly designs: DesignsService) {}

  @Get() @RequirePermission('items.manage')
  list(@Query() q: DesignListQuery) {
    return this.designs.list(q);
  }

  @Get(':id') @RequirePermission('items.manage')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.designs.get(id);
  }

  @Post('resolve') @RequirePermission('items.manage')
  resolve(@Body() dto: ResolveDesignDto) {
    return this.designs.resolve(dto);
  }

  @Patch(':id') @RequirePermission('items.manage')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateDesignDto) {
    return this.designs.update(id, dto);
  }
}
