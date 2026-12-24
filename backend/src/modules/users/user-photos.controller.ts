import {
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import { Authenticated, RequirePermission } from '../../common/decorators';
import { badRequest } from '../../common/errors';
import type { AppRequest } from '../../common/request-context';
import { MAX_PHOTO_BYTES, UserPhotosService } from './user-photos.service';

const Photo = () => FileInterceptor('file', { limits: { fileSize: MAX_PHOTO_BYTES } });
const bytesOf = (file?: Express.Multer.File): Buffer => {
  if (!file) throw badRequest('NO_FILE', 'لم يتم رفع ملف', undefined, 'No file was uploaded');
  return file.buffer;
};

/** Everybody sets their own picture; whoever manages users sets anybody's. */
@ApiTags('users')
@Controller()
export class UserPhotosController {
  constructor(private readonly photos: UserPhotosService) {}

  @Post('me/photo')
  @HttpCode(200)
  @Authenticated()
  @UseInterceptors(Photo())
  setMine(@Req() req: AppRequest, @UploadedFile() file?: Express.Multer.File) {
    return this.photos.set(req.user!.id, bytesOf(file));
  }

  @Delete('me/photo')
  @Authenticated()
  removeMine(@Req() req: AppRequest) {
    return this.photos.remove(req.user!.id);
  }

  @Post('users/:id/photo')
  @HttpCode(200)
  @RequirePermission('users.manage')
  @UseInterceptors(Photo())
  set(@Param('id', ParseUUIDPipe) id: string, @UploadedFile() file?: Express.Multer.File) {
    return this.photos.set(id, bytesOf(file));
  }

  @Delete('users/:id/photo')
  @RequirePermission('users.manage')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.photos.remove(id);
  }

  @Get('user-photos/:photoId')
  @Authenticated()
  @Header('Cache-Control', 'private, max-age=31536000, immutable')
  async read(@Param('photoId', ParseUUIDPipe) photoId: string) {
    return new StreamableFile(await this.photos.read(photoId), {
      type: 'image/webp',
      disposition: 'inline',
    });
  }
}
