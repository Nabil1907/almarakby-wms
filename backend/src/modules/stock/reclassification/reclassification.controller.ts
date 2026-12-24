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
import { Authenticated, RequirePermission, MaskRawPrices } from '../../../common/decorators';
import {
  CreateReclassificationDto,
  DecideReclassificationDto,
  ReclassificationListQuery,
} from './reclassification.dto';
import { ReclassificationService } from './reclassification.service';

@ApiTags('reclassification')
@MaskRawPrices()
@Controller('reclassifications')
export class ReclassificationController {
  constructor(private readonly reclass: ReclassificationService) {}

  @Get()
  @Authenticated()
  list(@Query() q: ReclassificationListQuery) {
    return this.reclass.list(q);
  }

  @Get(':id')
  @Authenticated()
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.reclass.get(id);
  }

  @Get(':id/pdf')
  @Authenticated()
  async pdf(@Param('id', ParseUUIDPipe) id: string) {
    return new StreamableFile(await this.reclass.pdf(id), {
      type: 'application/pdf',
      disposition: 'inline; filename="reclassification.pdf"',
    });
  }

  @Post()
  @RequirePermission('stock.reclassify', {
    scope: (req) => ({
      factoryId: req.body.factoryId as string,
      warehouseId: req.body.warehouseId as string,
    }),
  })
  create(@Body() dto: CreateReclassificationDto) {
    return this.reclass.create(dto);
  }

  @Post(':id/decide')
  @HttpCode(200)
  @Authenticated()
  decide(@Param('id', ParseUUIDPipe) id: string, @Body() dto: DecideReclassificationDto) {
    return this.reclass.decide(id, dto);
  }
}
