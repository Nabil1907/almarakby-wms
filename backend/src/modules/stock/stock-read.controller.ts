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
import { Authenticated, RequirePermission } from '../../common/decorators';
import { AccessService } from '../rbac/access.service';
import { MovesQuery, RemnantDto, RollLengthDto, RollQuery, StockQuery } from './stock-read.dto';
import { StockReadService } from './stock-read.service';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** The read side of the stock engine: balances, rolls and the ledger. All scoped, costs masked at the data level. */
@ApiTags('stock')
@Controller()
export class StockReadController {
  constructor(
    private readonly read: StockReadService,
    private readonly access: AccessService,
  ) {}

  @Get('stock')
  @RequirePermission('stock.view')
  list(@Query() q: StockQuery) {
    return this.read.stockList(q);
  }

  @Get('stock/summary')
  @RequirePermission('stock.view')
  summary() {
    return this.read.summary();
  }

  /** The "unclassified fabric" KPI: rolls received without a known owner yet, pending reclassification. */
  @Get('stock/unclassified')
  @RequirePermission('stock.view')
  unclassified() {
    return this.read.unclassifiedSummary();
  }

  @Get('stock/items/:id')
  @RequirePermission('stock.view')
  item(@Param('id', ParseUUIDPipe) id: string) {
    return this.read.stockItem(id);
  }

  @Get('rolls')
  @RequirePermission('rolls.view')
  rolls(@Query() q: RollQuery) {
    return this.read.rollList(q);
  }

  /** The scan box: roll code → roll id. Declared before `rolls/:id`. */
  @Get('rolls/by-code/:code')
  @RequirePermission('rolls.view')
  byCode(@Param('code') code: string) {
    return this.read.rollByCode(code);
  }

  @Get('rolls/:id')
  @RequirePermission('rolls.view')
  roll(@Param('id', ParseUUIDPipe) id: string) {
    return this.read.rollDetail(id);
  }

  // The warehouse is the roll's own: checked in the service after loading the roll.
  @Post('rolls/:id/length')
  @HttpCode(200)
  @RequirePermission('rolls.set_length')
  length(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RollLengthDto) {
    return this.read.setLength(id, dto.length);
  }

  @Post('rolls/:id/remnant')
  @HttpCode(200)
  @RequirePermission('rolls.mark_remnant')
  remnant(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RemnantDto) {
    return this.read.setRemnant(id, dto.on);
  }

  /** `stock.view` OR `reports.view`: the route carries @Authenticated and the check is made here. */
  @Get('moves')
  @Authenticated()
  async moves(@Query() q: MovesQuery) {
    await this.access.requireAny(['stock.view', 'reports.view']);
    const res = await this.read.moves(q);
    if (Buffer.isBuffer(res))
      return new StreamableFile(res, {
        type: XLSX,
        disposition: 'attachment; filename="moves.xlsx"',
      });
    return res;
  }
}
