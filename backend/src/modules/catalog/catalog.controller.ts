import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Authenticated, RequirePermission } from '../../common/decorators';
import { ListQuery } from '../../common/list-query';
import {
  AddSizesDto,
  BaseListQuery,
  CreateCategoryDto,
  CreateColorDto,
  CreateItemBaseDto,
  CreateItemDto,
  CreateUnitDto,
  ItemListQuery,
  SetItemLocationsDto,
  SetMinLevelsDto,
  SuggestCodeQuery,
  UpdateCategoryDto,
  UpdateColorDto,
  UpdateItemBaseDto,
  UpdateItemDto,
  UpdateUnitDto,
} from './catalog.dto';
import { ItemBasesService } from './item-bases.service';
import { ItemsService } from './items.service';
import { MasterListsService } from './master-lists.service';

const uuid = () => ParseUUIDPipe;

/** Reads are open to any logged-in user (every document picker needs them); writes need items.manage. */
@ApiTags('catalog')
@Controller()
export class CatalogController {
  constructor(
    private readonly lists: MasterListsService,
    private readonly bases: ItemBasesService,
    private readonly items: ItemsService,
  ) {}

  // ── categories ──
  @Get('categories')
  @Authenticated()
  categories(@Query() q: ListQuery) {
    return this.lists.listCategories(q);
  }
  @Post('categories')
  @RequirePermission('items.manage')
  createCategory(@Body() dto: CreateCategoryDto) {
    return this.lists.createCategory(dto);
  }
  @Patch('categories/:id')
  @RequirePermission('items.manage')
  updateCategory(@Param('id', uuid()) id: string, @Body() dto: UpdateCategoryDto) {
    return this.lists.updateCategory(id, dto);
  }
  @Post('categories/:id/deactivate')
  @HttpCode(200)
  @RequirePermission('items.manage')
  deactivateCategory(@Param('id', uuid()) id: string) {
    return this.lists.setCategoryActive(id, false);
  }
  @Post('categories/:id/activate')
  @HttpCode(200)
  @RequirePermission('items.manage')
  activateCategory(@Param('id', uuid()) id: string) {
    return this.lists.setCategoryActive(id, true);
  }

  // ── units ──
  @Get('units')
  @Authenticated()
  units(@Query() q: ListQuery) {
    return this.lists.listUnits(q);
  }
  @Post('units')
  @RequirePermission('items.manage')
  createUnit(@Body() dto: CreateUnitDto) {
    return this.lists.createUnit(dto);
  }
  @Patch('units/:id')
  @RequirePermission('items.manage')
  updateUnit(@Param('id', uuid()) id: string, @Body() dto: UpdateUnitDto) {
    return this.lists.updateUnit(id, dto);
  }
  @Post('units/:id/deactivate')
  @HttpCode(200)
  @RequirePermission('items.manage')
  deactivateUnit(@Param('id', uuid()) id: string) {
    return this.lists.setUnitActive(id, false);
  }
  @Post('units/:id/activate')
  @HttpCode(200)
  @RequirePermission('items.manage')
  activateUnit(@Param('id', uuid()) id: string) {
    return this.lists.setUnitActive(id, true);
  }

  // ── colors ──
  @Get('colors')
  @Authenticated()
  colors(@Query() q: ListQuery) {
    return this.lists.listColors(q);
  }
  @Post('colors')
  @RequirePermission('items.manage')
  createColor(@Body() dto: CreateColorDto) {
    return this.lists.createColor(dto);
  }
  @Patch('colors/:id')
  @RequirePermission('items.manage')
  updateColor(@Param('id', uuid()) id: string, @Body() dto: UpdateColorDto) {
    return this.lists.updateColor(id, dto);
  }
  @Post('colors/:id/deactivate')
  @HttpCode(200)
  @RequirePermission('items.manage')
  deactivateColor(@Param('id', uuid()) id: string) {
    return this.lists.setColorActive(id, false);
  }
  @Post('colors/:id/activate')
  @HttpCode(200)
  @RequirePermission('items.manage')
  activateColor(@Param('id', uuid()) id: string) {
    return this.lists.setColorActive(id, true);
  }

  // ── item bases ──
  @Get('item-bases')
  @Authenticated()
  listBases(@Query() q: BaseListQuery) {
    return this.bases.list(q);
  }
  @Get('item-bases/:id')
  @Authenticated()
  getBase(@Param('id', uuid()) id: string) {
    return this.bases.get(id);
  }
  @Get('item-bases/:id/suggest-code')
  @RequirePermission('items.manage')
  suggestCode(@Param('id', uuid()) id: string, @Query() q: SuggestCodeQuery) {
    return this.items.suggestCode(id, q);
  }
  @Post('item-bases')
  @RequirePermission('items.manage')
  createBase(@Body() dto: CreateItemBaseDto) {
    return this.bases.create(dto);
  }
  @Patch('item-bases/:id')
  @RequirePermission('items.manage')
  updateBase(@Param('id', uuid()) id: string, @Body() dto: UpdateItemBaseDto) {
    return this.bases.update(id, dto);
  }
  @Post('item-bases/:id/deactivate')
  @HttpCode(200)
  @RequirePermission('items.manage')
  deactivateBase(@Param('id', uuid()) id: string) {
    return this.bases.setActive(id, false);
  }
  @Post('item-bases/:id/activate')
  @HttpCode(200)
  @RequirePermission('items.manage')
  activateBase(@Param('id', uuid()) id: string) {
    return this.bases.setActive(id, true);
  }
  @Post('item-bases/:id/items')
  @RequirePermission('items.manage')
  createItem(@Param('id', uuid()) id: string, @Body() dto: CreateItemDto) {
    return this.items.create(id, dto);
  }

  // ── items (variants) ──
  @Get('items')
  @Authenticated()
  listItems(@Query() q: ItemListQuery) {
    return this.items.list(q);
  }
  /** Parses a customer-material code (`C00200302`) into its color and customer, so a create form
   *  can fill them in and ask the user to confirm. Returns `{ matched: false }` otherwise. */
  @Get('items/parse-code')
  @Authenticated()
  parseCode(@Query('code') code: string) {
    return this.items.parseCustomerMaterialCode(code ?? '');
  }
  @Get('items/:id')
  @Authenticated()
  getItem(@Param('id', uuid()) id: string) {
    return this.items.get(id);
  }
  @Patch('items/:id')
  @RequirePermission('items.manage')
  updateItem(@Param('id', uuid()) id: string, @Body() dto: UpdateItemDto) {
    return this.items.update(id, dto);
  }
  @Post('items/:id/deactivate')
  @HttpCode(200)
  @RequirePermission('items.manage')
  deactivateItem(@Param('id', uuid()) id: string) {
    return this.items.setActive(id, false);
  }
  @Post('items/:id/activate')
  @HttpCode(200)
  @RequirePermission('items.manage')
  activateItem(@Param('id', uuid()) id: string) {
    return this.items.setActive(id, true);
  }
  @Post('items/:id/sizes')
  @RequirePermission('items.manage')
  addSizes(@Param('id', uuid()) id: string, @Body() dto: AddSizesDto) {
    return this.items.addSizes(id, dto.sizes);
  }
  @Put('items/:id/min-levels')
  @RequirePermission('items.edit_min')
  setMinLevels(@Param('id', uuid()) id: string, @Body() dto: SetMinLevelsDto) {
    return this.items.setMinLevels(id, dto.levels);
  }
  // Scope is each location's warehouse, known only from the ids in the body: the service checks it.
  @Put('items/:id/locations')
  @RequirePermission('items.edit_location')
  setLocations(@Param('id', uuid()) id: string, @Body() dto: SetItemLocationsDto) {
    return this.items.setLocations(id, dto.locationIds);
  }
}
