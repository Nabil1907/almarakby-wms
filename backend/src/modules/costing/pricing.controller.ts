import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Authenticated, MaskRawPrices } from '../../common/decorators';
import { PriceReceiptDto, PricingListQuery } from './pricing.dto';
import { PricingService } from './pricing.service';

@ApiTags('pricing')
@MaskRawPrices()
@Controller('pricing/receipts')
export class PricingController {
  constructor(private readonly pricing: PricingService) {}

  @Get()
  @Authenticated()
  list(@Query() q: PricingListQuery) {
    return this.pricing.list(q);
  }

  @Get(':id')
  @Authenticated()
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.pricing.get(id);
  }

  /** The currencies and what each was worth on the day the goods came. */
  @Get(':id/rates')
  @Authenticated()
  rates(@Param('id', ParseUUIDPipe) id: string) {
    return this.pricing.rates(id);
  }

  @Post(':id')
  @HttpCode(200)
  @Authenticated()
  price(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PriceReceiptDto) {
    return this.pricing.price(id, dto);
  }
}
