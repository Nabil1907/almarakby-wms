import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Authenticated, RequirePermission } from '../../common/decorators';
import { ProductionBoardService } from './production-board.service';
import {
  BoardQuery,
  CutCountDto,
  HandOverDto,
  StartDto,
  UndoDto,
  WasteDto,
} from './production-moves.dto';
import { ProductionMovesService } from './production-moves.service';

/** The factory is known only after loading the series, so the services check the scope. */
@ApiTags('production')
@Controller('production')
export class ProductionMovesController {
  constructor(
    private readonly board: ProductionBoardService,
    private readonly moves: ProductionMovesService,
  ) {}

  @Get('board')
  @RequirePermission('production.view')
  getBoard(@Query() q: BoardQuery) {
    return this.board.board(q.factoryId);
  }

  @Get('cards/:seriesId/:itemId')
  @RequirePermission('production.view')
  card(
    @Param('seriesId', ParseUUIDPipe) seriesId: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
  ) {
    return this.board.card(seriesId, itemId);
  }

  @Post('start')
  @HttpCode(200)
  @RequirePermission('production.move')
  start(@Body() dto: StartDto) {
    return this.moves.start(dto);
  }

  @Post('hand-over')
  @HttpCode(200)
  @RequirePermission('production.move')
  handOver(@Body() dto: HandOverDto) {
    return this.moves.handOver(dto);
  }

  @Post('cut-count')
  @HttpCode(200)
  @RequirePermission('production.move')
  cutCount(@Body() dto: CutCountDto) {
    return this.moves.setCutCount(dto);
  }

  @Post('waste')
  @HttpCode(200)
  @RequirePermission('production.move')
  waste(@Body() dto: WasteDto) {
    return this.moves.waste(dto);
  }

  /** Needs `production.move` for one's own move of today, or `production.reverse`. */
  @Post('moves/:id/undo')
  @HttpCode(200)
  @Authenticated()
  undo(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UndoDto) {
    return this.moves.undo(id, dto);
  }
}
