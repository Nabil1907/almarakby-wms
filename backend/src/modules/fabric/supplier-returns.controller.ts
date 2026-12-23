import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Authenticated, MaskRawPrices, RequirePermission } from '../../common/decorators';
import {
  CreateSupplierReturnDto,
  DecideSupplierReturnDto,
  SupplierReturnListQuery,
} from './supplier-returns.dto';
import { SupplierReturnsService } from './supplier-returns.service';

@ApiTags('supplier-returns')
@MaskRawPrices()
@Controller('supplier-returns')
export class SupplierReturnsController {
  constructor(private readonly returns: SupplierReturnsService) {}

  @Get()
  @Authenticated()
  list(@Query() q: SupplierReturnListQuery) {
    return this.returns.list(q);
  }

  @Get(':id')
  @Authenticated()
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.returns.get(id);
  }

  @Post()
  @RequirePermission('supplier_returns.create', {
    scope: (req) => ({
      factoryId: req.body.factoryId as string,
      warehouseId: req.body.warehouseId as string,
    }),
  })
  create(@Body() dto: CreateSupplierReturnDto) {
    return this.returns.create(dto);
  }

  @Post(':id/decide')
  @HttpCode(200)
  @Authenticated()
  decide(@Param('id', ParseUUIDPipe) id: string, @Body() dto: DecideSupplierReturnDto) {
    return this.returns.decide(id, dto);
  }

  @Get(':id/pdf')
  @Authenticated()
  async pdf(@Param('id', ParseUUIDPipe) id: string) {
    const buf = await this.returns.pdf(id);
    return new StreamableFile(buf, {
      type: 'application/pdf',
      disposition: 'inline; filename="supplier-return.pdf"',
    });
  }
}
