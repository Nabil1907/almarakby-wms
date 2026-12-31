import { Body, Controller, Get, HttpCode, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Authenticated, RequirePermission } from '../../common/decorators';
import { WagePricesService } from './wage-prices.service';
import { WageSetupService } from './wage-setup.service';
import { PricesQuery, SavePricesDto, StartWeekDto } from './wages.dto';

/** الأجور. The services check the scope: a factory's money for its own people, prices for the whole company. */
@ApiTags('wages')
@Controller('wages')
export class WagesController {
  constructor(
    private readonly setup: WageSetupService,
    private readonly prices: WagePricesService,
  ) {}

  /** Whether pay has started, and the weeks the pages offer. For anyone with a key of the module. */
  @Get('setup')
  @Authenticated()
  view() {
    return this.setup.view();
  }

  @Put('setup/start-week')
  @RequirePermission('wages.prices')
  setStart(@Body() dto: StartWeekDto) {
    return this.setup.setStart(dto.startWeek);
  }

  @Get('prices')
  @RequirePermission('wages.view')
  listPrices(@Query() q: PricesQuery) {
    return this.prices.list(q.fromWeek);
  }

  /** Saves nothing: how many people were already paid for the work these prices touch. */
  @Post('prices/check')
  @HttpCode(200)
  @RequirePermission('wages.prices')
  checkPrices(@Body() dto: SavePricesDto) {
    return this.prices.check(dto);
  }

  @Put('prices')
  @RequirePermission('wages.prices')
  savePrices(@Body() dto: SavePricesDto) {
    return this.prices.save(dto);
  }
}
