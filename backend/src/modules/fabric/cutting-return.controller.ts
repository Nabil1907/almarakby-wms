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
import { CreateCuttingReturnDto, CuttingReturnListQuery } from './cutting-return.dto';
import { CuttingReturnService } from './cutting-return.service';

@ApiTags('cutting-returns')
@MaskRawPrices()
@Controller('cutting-returns')
export class CuttingReturnController {
  constructor(private readonly returns: CuttingReturnService) {}

  @Get()
  @Authenticated()
  list(@Query() q: CuttingReturnListQuery) {
    return this.returns.list(q);
  }

  @Get(':id')
  @Authenticated()
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.returns.get(id);
  }

  @Get(':id/pdf')
  @Authenticated()
  async pdf(@Param('id', ParseUUIDPipe) id: string) {
    return new StreamableFile(await this.returns.pdf(id), {
      type: 'application/pdf',
      disposition: 'inline; filename="cutting-return.pdf"',
    });
  }

  @Post()
  @RequirePermission('fabric.return_from_cutting', {
    scope: (req) => ({
      factoryId: req.body.factoryId as string,
      warehouseId: req.body.warehouseId as string,
    }),
  })
  create(@Body() dto: CreateCuttingReturnDto) {
    return this.returns.create(dto);
  }

  @Post(':id/reverse')
  @HttpCode(200)
  @Authenticated()
  reverse(@Param('id', ParseUUIDPipe) id: string, @Body('reason') reason: string) {
    return this.returns.reverse(id, reason);
  }
}
