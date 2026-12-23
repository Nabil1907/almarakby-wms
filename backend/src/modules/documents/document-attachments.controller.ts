import {
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import { Authenticated } from '../../common/decorators';
import { badRequest } from '../../common/errors';
import { DocumentAttachmentsService } from './document-attachments.service';

/** Files of any document that takes them. The keys depend on the document, so the service checks them. */
@ApiTags('documents')
@Controller('documents/:id/attachments')
export class DocumentAttachmentsController {
  constructor(private readonly attachments: DocumentAttachmentsService) {}

  @Get()
  @Authenticated()
  list(@Param('id', ParseUUIDPipe) id: string) {
    return this.attachments.list(id);
  }

  @Post()
  @HttpCode(201)
  @Authenticated()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  add(@Param('id', ParseUUIDPipe) id: string, @UploadedFile() file?: Express.Multer.File) {
    if (!file) throw badRequest('NO_FILE', 'لم يتم رفع ملف', undefined, 'No file was uploaded');
    return this.attachments.add(id, file);
  }

  @Get(':attachmentId/file')
  @Authenticated()
  async file(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
  ) {
    const f = await this.attachments.read(id, attachmentId);
    return new StreamableFile(f.content, { type: f.mimeType, disposition: 'inline' });
  }
}
