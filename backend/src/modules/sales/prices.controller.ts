import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Authenticated, RequirePermission } from '../../common/decorators';
import { PriceListQuery, SetPriceDto } from './prices.dto';
import { PricesService } from './prices.service';

@ApiTags('prices')
@Controller('admin/prices')
export class PricesController {
  constructor(private readonly prices: PricesService) {}

  @Get()
  @Authenticated()
  list(@Query() q: PriceListQuery) {
    return this.prices.list(q);
  }

  @Post()
  @RequirePermission('prices.set')
  set(@Body() dto: SetPriceDto) {
    return this.prices.set(dto);
  }
}
