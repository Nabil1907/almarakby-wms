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
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Authenticated, RequirePermission } from '../../common/decorators';
import {
  OutputSummaryQuery,
  SaveOutputDto,
  SetWorkerDto,
  WeeklySheetQuery,
} from './production-output.dto';
import { ProductionOutputService } from './production-output.service';

/** The factory is known only after loading the series or the machine, so the service checks the scope. */
@ApiTags('production')
@Controller('production')
export class ProductionOutputController {
  constructor(private readonly outputs: ProductionOutputService) {}

  @Get('output/weekly')
  @RequirePermission('production.view')
  weekly(@Query() q: WeeklySheetQuery) {
    return this.outputs.weekly(q);
  }

  @Get('output/summary')
  @RequirePermission('production.view')
  summary(@Query() q: OutputSummaryQuery) {
    return this.outputs.summary(q);
  }

  /** Needs `production.output` for the running week, or `production.correct` for one that ended. */
  @Post('output')
  @HttpCode(200)
  @Authenticated()
  save(@Body() dto: SaveOutputDto) {
    return this.outputs.save(dto);
  }

  @Put('workstations/:id/worker')
  @RequirePermission('production.output')
  setWorker(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SetWorkerDto) {
    return this.outputs.setWorker(id, dto);
  }
}
