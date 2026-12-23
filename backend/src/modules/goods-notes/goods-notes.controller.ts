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
import { Authenticated } from '../../common/decorators';
import { CustomerReturnsService } from './customer-returns.service';
import {
  CreateCustomerReturnDto,
  CreateScrapDto,
  DecideGoodsNoteDto,
  GoodsNoteListQuery,
  SoldIssueQuery,
} from './goods-notes.dto';
import { ScrapService } from './scrap.service';

const pdfFile = (buf: Buffer, name: string) =>
  new StreamableFile(buf, {
    type: 'application/pdf',
    disposition: `inline; filename="${name}.pdf"`,
  });

/** Permissions depend on the note's own warehouse, so the services check them. */
@ApiTags('customer-returns')
@Controller('customer-returns')
export class CustomerReturnsController {
  constructor(private readonly returns: CustomerReturnsService) {}

  @Get()
  @Authenticated()
  list(@Query() q: GoodsNoteListQuery) {
    return this.returns.list(q);
  }

  @Get('sold-issues')
  @Authenticated()
  soldIssues(@Query() q: SoldIssueQuery) {
    return this.returns.soldIssues(q);
  }

  @Get('sold-issues/:id')
  @Authenticated()
  soldIssue(@Param('id', ParseUUIDPipe) id: string) {
    return this.returns.soldIssue(id);
  }

  @Get(':id')
  @Authenticated()
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.returns.get(id);
  }

  @Post()
  @Authenticated()
  create(@Body() dto: CreateCustomerReturnDto) {
    return this.returns.create(dto);
  }

  @Post(':id/decide')
  @HttpCode(200)
  @Authenticated()
  decide(@Param('id', ParseUUIDPipe) id: string, @Body() dto: DecideGoodsNoteDto) {
    return this.returns.decide(id, dto);
  }

  @Get(':id/pdf')
  @Authenticated()
  async pdf(@Param('id', ParseUUIDPipe) id: string) {
    return pdfFile(await this.returns.pdf(id), 'customer-return');
  }
}

@ApiTags('scrap')
@Controller('scrap')
export class ScrapController {
  constructor(private readonly scrap: ScrapService) {}

  @Get()
  @Authenticated()
  list(@Query() q: GoodsNoteListQuery) {
    return this.scrap.list(q);
  }

  @Get(':id')
  @Authenticated()
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.scrap.get(id);
  }

  @Post()
  @Authenticated()
  create(@Body() dto: CreateScrapDto) {
    return this.scrap.create(dto);
  }

  @Post(':id/decide')
  @HttpCode(200)
  @Authenticated()
  decide(@Param('id', ParseUUIDPipe) id: string, @Body() dto: DecideGoodsNoteDto) {
    return this.scrap.decide(id, dto);
  }

  @Get(':id/pdf')
  @Authenticated()
  async pdf(@Param('id', ParseUUIDPipe) id: string) {
    return pdfFile(await this.scrap.pdf(id), 'scrap');
  }
}
