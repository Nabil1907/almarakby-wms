import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Authenticated, MaskRawPrices, RequirePermission } from '../../common/decorators';
import {
  CreateFinishedIssueDto,
  FinishedIssueListQuery,
  ProposeBatchDto,
} from './finished-issue.dto';
import { FinishedIssueService } from './finished-issue.service';

@ApiTags('finished-issue')
@MaskRawPrices()
@Controller('finished/issues')
export class FinishedIssueController {
  constructor(private readonly issues: FinishedIssueService) {}

  @Get()
  @Authenticated()
  list(@Query() q: FinishedIssueListQuery) {
    return this.issues.list(q);
  }

  @Get(':id')
  @Authenticated()
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.issues.get(id);
  }

  @Post('propose')
  @RequirePermission('finished.issue', {
    scope: (req) => ({ warehouseId: req.body.warehouseId as string }),
  })
  propose(@Body() dto: ProposeBatchDto) {
    return this.issues.proposeBatch(dto);
  }

  @Post()
  @RequirePermission('finished.issue', {
    scope: (req) => ({
      factoryId: req.body.factoryId as string,
      warehouseId: req.body.warehouseId as string,
    }),
  })
  create(@Body() dto: CreateFinishedIssueDto) {
    return this.issues.create(dto);
  }

  @Post(':id/reverse')
  @Authenticated()
  reverse(@Param('id', ParseUUIDPipe) id: string, @Body('reason') reason: string) {
    return this.issues.reverse(id, reason);
  }

  @Get(':id/pdf')
  @Authenticated()
  async pdf(@Param('id', ParseUUIDPipe) id: string) {
    const buf = await this.issues.pdf(id);
    return new StreamableFile(buf, {
      type: 'application/pdf',
      disposition: 'inline; filename="finished-issue.pdf"',
    });
  }
}
