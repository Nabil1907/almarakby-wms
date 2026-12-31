import { Body, Controller, Get, HttpCode, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Authenticated, RequirePermission } from '../../common/decorators';
import { WageAdvancesService } from './wage-advances.service';
import { WagePricesService } from './wage-prices.service';
import { WageSetupService } from './wage-setup.service';
import { DayQuery, PricesQuery, SaveAdvancesDto, SavePricesDto, StartWeekDto } from './wages.dto';

/** الأجور. The services check the scope: a factory's money for its own people, prices for the whole company. */
@ApiTags('wages')
@Controller('wages')
export class WagesController {
  constructor(
    private readonly setup: WageSetupService,
    private readonly prices: WagePricesService,
    private readonly advances: WageAdvancesService,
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

  /** One day of one factory. Pay figures are in it only for someone with `wages.view`. */
  @Get('advances')
  @RequirePermission('wages.advance')
  day(@Query() q: DayQuery) {
    return this.advances.day(q.factoryId, q.day);
  }

  @Put('advances')
  @RequirePermission('wages.advance')
  saveDay(@Body() dto: SaveAdvancesDto) {
    return this.advances.save(dto);
  }
}
