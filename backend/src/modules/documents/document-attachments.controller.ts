import {
  Controller,
  Get,
  HttpCode,
  Param,
  ParseEnumPipe,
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
import { PHOTO_KINDS, type PhotoKind } from './photo-kinds';

/** Files of any document that takes them. The keys depend on the document, so the service checks them. */
@ApiTags('documents')
@Controller('documents/:id/attachments')
export class DocumentAttachmentsController {
  constructor(private readonly attachments: DocumentAttachmentsService) {}

  @Get()
  @Authenticated()
  list(@Param('id', ParseUUIDPipe) id: string) {
    return this.attachments.list('documents', id);
  }

  @Post()
  @HttpCode(201)
  @Authenticated()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  add(@Param('id', ParseUUIDPipe) id: string, @UploadedFile() file?: Express.Multer.File) {
    if (!file) throw badRequest('NO_FILE', 'لم يتم رفع ملف', undefined, 'No file was uploaded');
    return this.attachments.add('documents', id, file);
  }

  @Get(':attachmentId/file')
  @Authenticated()
  async file(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
  ) {
    const f = await this.attachments.read('documents', id, attachmentId);
    return new StreamableFile(f.content, { type: f.mimeType, disposition: 'inline' });
  }
}

/** The same for the photos of an item, a customer's order line or an invoice. */
@ApiTags('files')
@Controller('files/:kind/:id/attachments')
export class PhotosController {
  constructor(private readonly attachments: DocumentAttachmentsService) {}

  @Get()
  @Authenticated()
  list(
    @Param('kind', new ParseEnumPipe(PHOTO_KINDS)) kind: PhotoKind,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.attachments.list(kind, id);
  }

  @Post()
  @HttpCode(201)
  @Authenticated()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  add(
    @Param('kind', new ParseEnumPipe(PHOTO_KINDS)) kind: PhotoKind,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw badRequest('NO_FILE', 'لم يتم رفع ملف', undefined, 'No file was uploaded');
    return this.attachments.add(kind, id, file);
  }

  @Get(':attachmentId/file')
  @Authenticated()
  async file(
    @Param('kind', new ParseEnumPipe(PHOTO_KINDS)) kind: PhotoKind,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
  ) {
    const f = await this.attachments.read(kind, id, attachmentId);
    return new StreamableFile(f.content, { type: f.mimeType, disposition: 'inline' });
  }
}
