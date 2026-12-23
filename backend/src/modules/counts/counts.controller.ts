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
import { Authenticated } from '../../common/decorators';
import {
  AddCountItemDto,
  CountListQuery,
  DecideCountDto,
  OpenCountDto,
  RecountDto,
  SaveCountDto,
} from './count.dto';
import { CountService } from './count.service';

/** Which key a step needs depends on the count and its warehouse, so the service checks it. */
@ApiTags('counts')
@Controller('counts')
export class CountsController {
  constructor(private readonly counts: CountService) {}

  @Get()
  @Authenticated()
  list(@Query() q: CountListQuery) {
    return this.counts.list(q);
  }

  @Get(':id')
  @Authenticated()
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.counts.get(id);
  }

  @Post()
  @Authenticated()
  open(@Body() dto: OpenCountDto) {
    return this.counts.open(dto);
  }

  @Put(':id/entries')
  @Authenticated()
  save(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveCountDto) {
    return this.counts.save(id, dto);
  }

  @Post(':id/items')
  @HttpCode(200)
  @Authenticated()
  addItem(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AddCountItemDto) {
    return this.counts.addItem(id, dto);
  }

  @Post(':id/submit')
  @HttpCode(200)
  @Authenticated()
  submit(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveCountDto) {
    return this.counts.submit(id, dto);
  }

  @Post(':id/decide')
  @HttpCode(200)
  @Authenticated()
  decide(@Param('id', ParseUUIDPipe) id: string, @Body() dto: DecideCountDto) {
    return this.counts.decide(id, dto);
  }

  @Post(':id/recount')
  @HttpCode(200)
  @Authenticated()
  recount(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RecountDto) {
    return this.counts.recount(id, dto);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @Authenticated()
  cancel(@Param('id', ParseUUIDPipe) id: string) {
    return this.counts.cancel(id);
  }

  @Get(':id/pdf')
  @Authenticated()
  async pdf(@Param('id', ParseUUIDPipe) id: string) {
    const buf = await this.counts.pdf(id);
    return new StreamableFile(buf, {
      type: 'application/pdf',
      disposition: 'inline; filename="count.pdf"',
    });
  }
}
