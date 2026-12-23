import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import { badRequest } from '../../common/errors';
import { RequirePermission } from '../../common/decorators';
import { DeliveryNoteService } from './delivery-note.service';

@ApiTags('delivery-note')
@Controller('invoices/:id/delivery-note')
export class DeliveryNoteController {
  constructor(private readonly deliveryNote: DeliveryNoteService) {}

  @Get('pdf')
  @RequirePermission('prices.view')
  async pdf(@Param('id', ParseUUIDPipe) id: string) {
    const buf = await this.deliveryNote.pdf(id);
    return new StreamableFile(buf, { type: 'application/pdf', disposition: 'inline; filename="delivery-note.pdf"' });
  }

  @Post('sign')
  @RequirePermission('delivery_note.print')
  sign(@Param('id', ParseUUIDPipe) id: string) {
    return this.deliveryNote.markSigned(id);
  }

  @Post('photo')
  @HttpCode(201)
  @RequirePermission('delivery_note.print')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  uploadPhoto(@Param('id', ParseUUIDPipe) id: string, @UploadedFile() file?: Express.Multer.File) {
    if (!file) throw badRequest('NO_FILE', 'لم يتم رفع ملف', undefined, 'No file was uploaded');
    return this.deliveryNote.uploadPhoto(id, file);
  }
}
