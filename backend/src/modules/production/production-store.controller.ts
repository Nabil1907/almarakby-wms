import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Authenticated, RequirePermission } from '../../common/decorators';
import { CountHandoverDto, SendToStoreDto } from './production-store.dto';
import { ProductionStoreService } from './production-store.service';

/** Between dressing and the store. The services check the scope, which the hand-over decides. */
@ApiTags('production')
@Controller('production')
export class ProductionStoreController {
  constructor(private readonly store: ProductionStoreService) {}

  @Post('to-store')
  @HttpCode(200)
  @RequirePermission('production.move')
  send(@Body() dto: SendToStoreDto) {
    return this.store.send(dto);
  }

  @Get('handovers')
  @RequirePermission('finished.receive')
  waiting() {
    return this.store.waiting();
  }

  /** Needs `finished.receive` for its store, or `production.view` in its factory. */
  @Get('handovers/:id')
  @Authenticated()
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.store.get(id);
  }

  @Post('handovers/:id/receive')
  @HttpCode(200)
  @RequirePermission('finished.receive')
  count(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CountHandoverDto) {
    return this.store.count(id, dto);
  }

  /** Needs `production.move` for one's own, or `production.reverse`. */
  @Post('handovers/:id/cancel')
  @HttpCode(200)
  @Authenticated()
  cancel(@Param('id', ParseUUIDPipe) id: string) {
    return this.store.cancel(id);
  }
}
