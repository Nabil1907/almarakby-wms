import { BadRequestException, Body, Controller, Get, HttpCode, Param, Patch, Post, Put, Query, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { IsEnum, IsOptional } from 'class-validator';
import { Authenticated, Public, RequirePermission } from '../../common/decorators';
import { BrandService, type LogoVariant } from './brand.service';
import { CurrenciesService } from './currencies.service';
import { CreateCurrencyDto, UpdateCurrencyDto, UpdateSettingsDto } from './settings.dto';
import { SettingsService } from './settings.service';

class ActiveQuery {
  @IsOptional() @IsEnum(['true', 'false', 'all']) active?: 'true' | 'false' | 'all';
}

function variantOf(v: unknown): LogoVariant {
  if (v !== 'dark' && v !== 'light') throw new BadRequestException('variant must be "dark" or "light"');
  return v;
}

@ApiTags('settings')
@Controller()
export class SettingsController {
  constructor(
    private readonly currencies: CurrenciesService,
    private readonly settings: SettingsService,
    private readonly brand: BrandService,
  ) {}

  /** Public: the login page, loading screen and error pages need the logo before authenticating. */
  @Get('brand/logo') @Public()
  async logo(@Query('variant') variant: unknown, @Query('shield') shield: unknown, @Res({ passthrough: true }) res: Response) {
    const v = variantOf(variant ?? 'dark');
    const { buffer, mimeType } = shield === 'true' ? await this.brand.getShield(v) : await this.brand.getLogo(v);
    res.set({ 'Content-Type': mimeType, 'Cache-Control': 'no-cache' });
    return new StreamableFile(buffer);
  }

  @Post('settings/logo') @RequirePermission('settings.manage')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 1024 * 1024 } }))
  uploadLogo(@Query('variant') variant: unknown, @UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('file is required');
    return this.brand.setLogo(variantOf(variant), file);
  }

  /** Pickers and forms need the currencies; the rate only pre-fills a form. */
  @Get('currencies') @Authenticated()
  list(@Query() q: ActiveQuery) {
    return this.currencies.list(q.active);
  }
  @Get('currencies/:code/history') @Authenticated()
  history(@Param('code') code: string) {
    return this.currencies.history(code);
  }
  @Post('currencies') @RequirePermission('settings.manage')
  create(@Body() dto: CreateCurrencyDto) {
    return this.currencies.create(dto);
  }
  @Patch('currencies/:code') @RequirePermission('settings.manage')
  update(@Param('code') code: string, @Body() dto: UpdateCurrencyDto) {
    return this.currencies.update(code, dto);
  }
  @Post('currencies/:code/deactivate') @HttpCode(200) @RequirePermission('settings.manage')
  deactivate(@Param('code') code: string) {
    return this.currencies.setActive(code, false);
  }
  @Post('currencies/:code/activate') @HttpCode(200) @RequirePermission('settings.manage')
  activate(@Param('code') code: string) {
    return this.currencies.setActive(code, true);
  }

  @Get('settings') @RequirePermission('settings.manage')
  getSettings() {
    return this.settings.getAll();
  }
  @Put('settings') @RequirePermission('settings.manage')
  updateSettings(@Body() dto: UpdateSettingsDto) {
    return this.settings.update(dto);
  }
}
