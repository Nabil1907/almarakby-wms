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
import { CreateFinishedReceiptDto, FinishedReceiptListQuery } from './finished-receipts.dto';
import { FinishedReceiptsService } from './finished-receipts.service';

@ApiTags('finished-receipts')
@MaskRawPrices()
@Controller('finished/receipts')
export class FinishedReceiptsController {
  constructor(private readonly receipts: FinishedReceiptsService) {}

  @Get()
  @Authenticated()
  list(@Query() q: FinishedReceiptListQuery) {
    return this.receipts.list(q);
  }

  @Get(':id')
  @Authenticated()
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.receipts.get(id);
  }

  @Post()
  @RequirePermission('finished.receive', {
    scope: (req) => ({
      factoryId: req.body.factoryId as string,
      warehouseId: req.body.warehouseId as string,
    }),
  })
  create(@Body() dto: CreateFinishedReceiptDto) {
    return this.receipts.create(dto);
  }

  @Post(':id/reverse')
  @Authenticated()
  reverse(@Param('id', ParseUUIDPipe) id: string, @Body('reason') reason: string) {
    return this.receipts.reverse(id, reason);
  }

  @Get(':id/pdf')
  @Authenticated()
  async pdf(@Param('id', ParseUUIDPipe) id: string) {
    const buf = await this.receipts.pdf(id);
    return new StreamableFile(buf, {
      type: 'application/pdf',
      disposition: 'inline; filename="finished-receipt.pdf"',
    });
  }
}
