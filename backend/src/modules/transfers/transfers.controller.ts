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
  CreateTransferDto,
  DecideTransferDto,
  ReceiveTransferDto,
  ResolveTransferDiffDto,
} from './transfers.dto';
import { TransfersService } from './transfers.service';

@ApiTags('transfers')
@MaskRawPrices()
@Controller('transfers')
export class TransfersController {
  constructor(private readonly transfers: TransfersService) {}

  @Get()
  @Authenticated()
  list(@Query() q: { factoryId?: string; warehouseId?: string; status?: string }) {
    return this.transfers.list(q);
  }

  @Get(':id')
  @Authenticated()
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.transfers.get(id);
  }

  @Post()
  @RequirePermission('transfers.create', {
    scope: (req) => ({
      factoryId: req.body.factoryId as string,
      warehouseId: req.body.warehouseId as string,
    }),
  })
  create(@Body() dto: CreateTransferDto) {
    return this.transfers.create(dto);
  }

  @Post(':id/decide')
  @HttpCode(200)
  @Authenticated()
  decide(@Param('id', ParseUUIDPipe) id: string, @Body() dto: DecideTransferDto) {
    return this.transfers.decide(id, dto);
  }

  @Post(':id/send')
  @HttpCode(200)
  @Authenticated()
  send(@Param('id', ParseUUIDPipe) id: string) {
    return this.transfers.send(id);
  }

  @Post(':id/receive')
  @HttpCode(200)
  @Authenticated()
  receive(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReceiveTransferDto) {
    return this.transfers.receive(id, dto);
  }

  @Post(':id/resolve')
  @HttpCode(200)
  @Authenticated()
  resolve(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ResolveTransferDiffDto) {
    return this.transfers.resolve(id, dto);
  }

  @Get(':id/pdf')
  @Authenticated()
  async pdf(@Param('id', ParseUUIDPipe) id: string) {
    const buf = await this.transfers.pdf(id);
    return new StreamableFile(buf, {
      type: 'application/pdf',
      disposition: 'inline; filename="transfer.pdf"',
    });
  }
}
