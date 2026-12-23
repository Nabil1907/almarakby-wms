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
import { Authenticated, MaskRawPrices, RequirePermission } from '../../common/decorators';
import {
  CreateFabricIssueDto,
  DecideFabricIssueDto,
  FabricIssueListQuery,
} from './fabric-issue.dto';
import { FabricIssueService } from './fabric-issue.service';

@ApiTags('fabric-issues')
@MaskRawPrices()
@Controller('fabric-issues')
export class FabricIssueController {
  constructor(private readonly issues: FabricIssueService) {}

  @Get()
  @Authenticated()
  list(@Query() q: FabricIssueListQuery) {
    return this.issues.list(q);
  }

  @Get(':id')
  @Authenticated()
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.issues.get(id);
  }

  @Post()
  @RequirePermission('fabric.issue', {
    scope: (req) => ({
      factoryId: req.body.factoryId as string,
      warehouseId: req.body.warehouseId as string,
    }),
  })
  create(@Body() dto: CreateFabricIssueDto) {
    return this.issues.create(dto);
  }

  @Post(':id/decide')
  @HttpCode(200)
  @Authenticated()
  decide(@Param('id', ParseUUIDPipe) id: string, @Body() dto: DecideFabricIssueDto) {
    return this.issues.decide(id, dto);
  }

  @Post(':id/reverse')
  @HttpCode(200)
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
      disposition: 'inline; filename="fabric-issue.pdf"',
    });
  }
}
