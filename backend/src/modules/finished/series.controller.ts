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
import { Authenticated, MaskRawPrices, RequirePermission } from '../../common/decorators';
import { OpenSeriesDto, RecordVarianceDto, SeriesListQuery, SetSeriesPlanDto } from './series.dto';
import { SeriesService } from './series.service';

@ApiTags('series')
@MaskRawPrices()
@Controller('series')
export class SeriesController {
  constructor(private readonly series: SeriesService) {}

  @Get()
  @Authenticated()
  list(@Query() q: SeriesListQuery) {
    return this.series.list(q);
  }

  @Get(':id')
  @Authenticated()
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.series.get(id);
  }

  @Post()
  @RequirePermission('series.manage', {
    scope: (req) => ({ factoryId: req.body.factoryId as string }),
  })
  open(@Body() dto: OpenSeriesDto) {
    return this.series.open(dto);
  }

  @Put(':id/plan')
  @Authenticated()
  setPlan(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SetSeriesPlanDto) {
    return this.series.setPlan(id, dto);
  }

  @Post(':id/variances')
  @HttpCode(200)
  @Authenticated()
  recordVariance(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RecordVarianceDto) {
    return this.series.recordVariance(id, dto);
  }

  @Post(':id/close')
  @HttpCode(200)
  @Authenticated()
  close(@Param('id', ParseUUIDPipe) id: string) {
    return this.series.close(id);
  }

  @Get(':id/pdf')
  @Authenticated()
  async pdf(@Param('id', ParseUUIDPipe) id: string) {
    const buf = await this.series.pdf(id);
    return new StreamableFile(buf, {
      type: 'application/pdf',
      disposition: 'inline; filename="series-card.pdf"',
    });
  }
}
