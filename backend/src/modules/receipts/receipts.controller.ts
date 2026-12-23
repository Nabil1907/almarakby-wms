import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import { Authenticated, RequirePermission, MaskRawPrices } from '../../common/decorators';
import { badRequest } from '../../common/errors';
import {
  CreateReceiptDto,
  ReceiptListQuery,
  ReturnReceiptDto,
  ReverseReceiptDto,
  ShortageDecisionDto,
  SubmitReceiptDto,
  UpdateReceiptDto,
} from './receipts.dto';
import { DocumentAttachmentsService } from '../documents/document-attachments.service';
import { ReceiptsService } from './receipts.service';

@ApiTags('receipts')
@MaskRawPrices()
@Controller('receipts')
export class ReceiptsController {
  constructor(
    private readonly receipts: ReceiptsService,
    private readonly attachments: DocumentAttachmentsService,
  ) {}

  @Get()
  @Authenticated()
  list(@Query() q: ReceiptListQuery) {
    return this.receipts.list(q);
  }

  @Get(':id')
  @Authenticated()
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.receipts.get(id);
  }

  @Post()
  @RequirePermission('receipts.create', {
    scope: (req) => ({
      factoryId: req.body.factoryId as string,
      warehouseId: req.body.warehouseId as string,
    }),
  })
  create(@Body() dto: CreateReceiptDto) {
    return this.receipts.create(dto);
  }

  @Patch(':id')
  @Authenticated()
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateReceiptDto) {
    return this.receipts.update(id, dto);
  }

  @Post(':id/submit')
  @HttpCode(200)
  @Authenticated()
  submit(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SubmitReceiptDto) {
    return this.receipts.submit(id, dto);
  }

  @Post(':id/confirm')
  @HttpCode(200)
  @Authenticated()
  confirm(@Param('id', ParseUUIDPipe) id: string) {
    return this.receipts.confirm(id);
  }

  @Post(':id/return')
  @HttpCode(200)
  @Authenticated()
  returnReceipt(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReturnReceiptDto) {
    return this.receipts.returnToCreator(id, dto);
  }

  @Post(':id/shortage-decision')
  @HttpCode(200)
  @Authenticated()
  shortageDecision(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ShortageDecisionDto) {
    return this.receipts.decideShortage(id, dto);
  }

  @Post(':id/reverse')
  @HttpCode(200)
  @Authenticated()
  reverse(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReverseReceiptDto) {
    return this.receipts.reverse(id, dto);
  }

  @Get(':id/pdf')
  @Authenticated()
  async pdf(@Param('id', ParseUUIDPipe) id: string) {
    const buf = await this.receipts.pdf(id);
    return new StreamableFile(buf, {
      type: 'application/pdf',
      disposition: 'inline; filename="receipt.pdf"',
    });
  }

  @Post(':id/attachments')
  @HttpCode(201)
  @Authenticated()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  addAttachment(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw badRequest('NO_FILE', 'لم يتم رفع ملف', undefined, 'No file was uploaded');
    return this.attachments.add('documents', id, file);
  }

  @Get(':id/attachments')
  @Authenticated()
  listAttachments(@Param('id', ParseUUIDPipe) id: string) {
    return this.attachments.list('documents', id);
  }
}
