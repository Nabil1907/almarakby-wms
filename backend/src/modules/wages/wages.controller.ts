import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Authenticated, RequirePermission } from '../../common/decorators';
import { WageAdvancesService } from './wage-advances.service';
import { WagePayService } from './wage-pay.service';
import { WagePaydayService } from './wage-payday.service';
import { WagePrintService } from './wage-print.service';
import { WagePricesService } from './wage-prices.service';
import { WageSetupService } from './wage-setup.service';
import {
  CancelPaymentDto,
  DayQuery,
  PayDto,
  PaydayQuery,
  PricesQuery,
  SaveAdvancesDto,
  SavePricesDto,
  SaveWorkerPricesDto,
  StartWeekDto,
  WeekQuery,
} from './wages.dto';

/** الأجور. The services check the scope: a factory's money for its own people, prices for the whole company. */
@ApiTags('wages')
@Controller('wages')
export class WagesController {
  constructor(
    private readonly setup: WageSetupService,
    private readonly prices: WagePricesService,
    private readonly advances: WageAdvancesService,
    private readonly payday: WagePaydayService,
    private readonly payments: WagePayService,
    private readonly prints: WagePrintService,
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

  /** Who has a price of their own on a step. */
  @Get('prices/:stepId/workers')
  @RequirePermission('wages.view')
  stepWorkers(@Param('stepId', ParseUUIDPipe) stepId: string, @Query() q: PricesQuery) {
    return this.prices.workers(stepId, q.fromWeek);
  }

  @Post('prices/:stepId/workers/check')
  @HttpCode(200)
  @RequirePermission('wages.prices')
  checkWorkerPrices(
    @Param('stepId', ParseUUIDPipe) stepId: string,
    @Body() dto: SaveWorkerPricesDto,
  ) {
    return this.prices.checkWorkers(stepId, dto);
  }

  @Put('prices/:stepId/workers')
  @RequirePermission('wages.prices')
  saveWorkerPrices(
    @Param('stepId', ParseUUIDPipe) stepId: string,
    @Body() dto: SaveWorkerPricesDto,
  ) {
    return this.prices.saveWorkers(stepId, dto);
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

  /** A week of one factory: the last that ended, unless another is asked for. */
  @Get('payday')
  @RequirePermission('wages.view')
  list(@Query() q: PaydayQuery) {
    return this.payday.list(q.factoryId, q.week);
  }

  @Get('payday/pdf')
  @RequirePermission('wages.view')
  async listPdf(@Query() q: PaydayQuery) {
    return pdf(await this.prints.list(q.factoryId, q.week), 'wages');
  }

  @Get('workers/:id/statement/pdf')
  @RequirePermission('wages.view')
  async statementPdf(@Param('id', ParseUUIDPipe) id: string, @Query() q: WeekQuery) {
    return pdf(await this.prints.statement(id, q.week), 'wage-statement');
  }

  @Get('workers/:id/statement')
  @RequirePermission('wages.view')
  statement(@Param('id', ParseUUIDPipe) id: string, @Query() q: WeekQuery) {
    return this.payday.statement(id, q.week);
  }

  @Post('settlements')
  @HttpCode(200)
  @RequirePermission('wages.pay')
  pay(@Body() dto: PayDto) {
    return this.payments.pay(dto);
  }

  @Post('settlements/:id/cancel')
  @HttpCode(200)
  @RequirePermission('wages.pay')
  cancel(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelPaymentDto) {
    return this.payments.cancel(id, dto.reason);
  }
}

const pdf = (file: Buffer, name: string) =>
  new StreamableFile(file, {
    type: 'application/pdf',
    disposition: `inline; filename="${name}.pdf"`,
  });
