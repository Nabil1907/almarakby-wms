import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import { Authenticated, RequirePermission } from '../../common/decorators';
import {
  AddItemDto,
  CartelaListQuery,
  CompleteCartelaDto,
  CreateCartelaDto,
  LinkCartelaDto,
  MatchCartelaDto,
} from './cartelas.dto';
import { CartelasService, MAX_CARTELA_PHOTO_BYTES } from './cartelas.service';

const Photo = () => FileInterceptor('file', { limits: { fileSize: MAX_CARTELA_PHOTO_BYTES } });

/** Swatch cards. Adding one (or a plain new item) is the storekeeper's; saying what it is, the owner's. */
@ApiTags('cartelas')
@Controller()
export class CartelasController {
  constructor(private readonly cartelas: CartelasService) {}

  @Get('cartelas')
  @RequirePermission('items.complete')
  list(@Query() q: CartelaListQuery) {
    return this.cartelas.list(q.state);
  }

  @Post('cartelas/matches')
  @HttpCode(200)
  @RequirePermission('items.add')
  @UseInterceptors(Photo())
  matches(@Body() dto: MatchCartelaDto, @UploadedFile() file?: Express.Multer.File) {
    return this.cartelas.matches(dto, file?.buffer);
  }

  @Post('cartelas')
  @RequirePermission('items.add')
  @UseInterceptors(Photo())
  create(@Body() dto: CreateCartelaDto, @UploadedFile() file?: Express.Multer.File) {
    return this.cartelas.create(dto, file?.buffer);
  }

  @Post('cartelas/:id/complete')
  @HttpCode(200)
  @RequirePermission('items.complete')
  complete(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CompleteCartelaDto) {
    return this.cartelas.complete(id, dto);
  }

  @Post('cartelas/:id/link')
  @HttpCode(200)
  @RequirePermission('items.complete')
  link(@Param('id', ParseUUIDPipe) id: string, @Body() dto: LinkCartelaDto) {
    return this.cartelas.link(id, dto);
  }

  @Post('items')
  @RequirePermission('items.add')
  addItem(@Body() dto: AddItemDto) {
    return this.cartelas.addItem(dto);
  }

  @Get('cartela-photos/:photoId')
  @Authenticated()
  @Header('Cache-Control', 'private, max-age=31536000, immutable')
  async photo(@Param('photoId', ParseUUIDPipe) photoId: string) {
    return new StreamableFile(await this.cartelas.readPhoto(photoId), {
      type: 'image/webp',
      disposition: 'inline',
    });
  }
}
