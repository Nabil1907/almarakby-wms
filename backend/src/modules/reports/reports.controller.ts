import { Controller, Get, Param, Query, StreamableFile } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { RequirePermission } from '../../common/decorators';
import { ReportQuery } from './report.dto';
import { ReportsService } from './reports.service';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

@ApiTags('reports')
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get()
  @RequirePermission('reports.view')
  list() {
    return this.reports.list();
  }

  @Get(':key')
  @RequirePermission('reports.view')
  run(@Param('key') key: string, @Query() q: ReportQuery) {
    return this.reports.run(key, q);
  }

  /** `export.excel` is asked for in the service, on top of the report's own permission. */
  @Get(':key/xlsx')
  @RequirePermission('reports.view')
  async excel(@Param('key') key: string, @Query() q: ReportQuery) {
    return new StreamableFile(await this.reports.excel(key, q), {
      type: XLSX,
      disposition: `attachment; filename="${key.replace(/[^a-z-]/g, '')}.xlsx"`,
    });
  }
}
