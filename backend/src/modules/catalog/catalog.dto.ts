import { applyDecorators } from '@nestjs/common';
import { TrackingMode } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { ProductionPart } from '../../common/enums';
import { CODE_MESSAGE, CODE_PATTERN } from '../../common/errors';
import { ListQuery } from '../../common/list-query';
import { NameAr, NameArOptional, NameEn, NameEnPatch } from '../../common/names';

const upper = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;
const emptyToNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;
const asString = ({ value }: { value: unknown }) =>
  typeof value === 'number' ? String(value) : value;

/** A positive decimal with at most 3 digits after the point (Decimal(14,3)). */
export const DECIMAL_3 = /^\d{1,11}(\.\d{1,3})?$/;

/** A positive decimal with at most 6 digits after the point (Decimal(18,6)): purchaseFactor. */
export const DECIMAL_6 = /^\d{1,12}(\.\d{1,6})?$/;
const DECIMAL_6_MSG = 'يجب أن يكون رقمًا موجبًا بحد أقصى 6 أرقام بعد العلامة العشرية';

export class CreateCategoryDto {
  @Transform(upper) @Matches(CODE_PATTERN, { message: CODE_MESSAGE }) code!: string;
  @NameAr(2, 80) nameAr!: string;
  @NameEn(2, 80) nameEn!: string;
  @IsEnum(TrackingMode) trackingMode!: TrackingMode;
}

export class UpdateCategoryDto {
  @NameArOptional(2, 80) nameAr?: string;
  @NameEnPatch(2, 80) nameEn?: string;
  @IsOptional() @IsEnum(TrackingMode) trackingMode?: TrackingMode;
}

export class CreateUnitDto {
  @Transform(upper) @Matches(CODE_PATTERN, { message: CODE_MESSAGE }) code!: string;
  @NameAr(1, 40) nameAr!: string;
  @NameEn(1, 40) nameEn!: string;
}

export class UpdateUnitDto {
  @NameArOptional(1, 40) nameAr?: string;
  @NameEnPatch(1, 40) nameEn?: string;
}

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;

export class CreateColorDto {
  @Transform(upper) @Matches(CODE_PATTERN, { message: CODE_MESSAGE }) code!: string;
  @NameAr(1, 40) nameAr!: string;
  @NameEn(1, 40) nameEn!: string;
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v != null)
  @Matches(HEX_COLOR, { message: 'لون غير صالح' })
  hex?: string | null;
}

export class UpdateColorDto {
  @NameArOptional(1, 40) nameAr?: string;
  @NameEnPatch(1, 40) nameEn?: string;
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v != null)
  @Matches(HEX_COLOR, { message: 'لون غير صالح' })
  hex?: string | null;
}

/** Starts with a letter, then letters/digits/`-`, up to 12 characters (e.g. `TW` or `D2074`). */
export const ITEM_BASE_CODE_PATTERN = /^[A-Z][A-Z0-9-]{0,11}$/;
const ITEM_BASE_CODE_MESSAGE =
  'كود الصنف الأساسي يبدأ بحرف ثم حروف أو أرقام أو شرطة، بحد أقصى 12 حرفًا';

const ProductionParts = () =>
  applyDecorators(
    ArrayNotEmpty({ message: 'اختار قطعة واحدة على الأقل' }),
    ArrayUnique(),
    IsIn(Object.values(ProductionPart), { each: true }),
  );

export class CreateItemBaseDto {
  @Transform(upper)
  @Matches(ITEM_BASE_CODE_PATTERN, { message: ITEM_BASE_CODE_MESSAGE })
  code!: string;
  @NameAr(2, 120) nameAr!: string;
  @NameEn(2, 120) nameEn!: string;
  @IsUUID() categoryId!: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(80) origin?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(200) spec?: string | null;
  @IsUUID() stockUnitId!: string;
  @IsUUID() purchaseUnitId!: string;
  @Transform(asString) @Matches(DECIMAL_6, { message: DECIMAL_6_MSG }) purchaseFactor!: string;
  /** Finished goods: the pieces followed in production. Both when left out. */
  @IsOptional() @ProductionParts() productionParts?: (keyof typeof ProductionPart)[];
}

export class UpdateItemBaseDto {
  @NameArOptional(2, 120) nameAr?: string;
  @NameEnPatch(2, 120) nameEn?: string;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(80) origin?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(200) spec?: string | null;
  @IsOptional() @IsUUID() stockUnitId?: string;
  @IsOptional() @IsUUID() purchaseUnitId?: string;
  @IsOptional()
  @Transform(asString)
  @Matches(DECIMAL_6, { message: DECIMAL_6_MSG })
  purchaseFactor?: string;
  @IsOptional() @ProductionParts() productionParts?: (keyof typeof ProductionPart)[];
}

const HEX = /^#[0-9A-Fa-f]{6}$/;
/** Upper case, letters/digits/`-`, same character set as item-base codes; length up to 24 like other codes. */
export const ITEM_CODE_PATTERN = /^[A-Z0-9][A-Z0-9-]{0,23}$/;
const ITEM_CODE_MESSAGE = 'كود الصنف يجب أن يكون حروفًا إنجليزية كبيرة وأرقامًا وشرطات فقط';

export class CreateItemDto {
  @NameAr(1, 80) variantNameAr!: string;
  @NameEn(1, 80) variantNameEn!: string;
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v != null)
  @Matches(HEX, { message: 'لون غير صالح' })
  colorHex?: string | null;
  /** An admin may type the code instead of the generated `{base}-{NN}`; an import may bring its own. */
  @IsOptional()
  @Transform(upper)
  @Matches(ITEM_CODE_PATTERN, { message: ITEM_CODE_MESSAGE })
  code?: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(40) designNo?: string | null;
  @IsOptional() @Transform(emptyToNull) @ValidateIf((_, v) => v != null) @IsUUID() colorId?:
    string | null;
  @IsOptional() @Transform(emptyToNull) @ValidateIf((_, v) => v != null) @IsUUID() customerId?:
    string | null;
  /** Fabric: the design it is printed or woven from. Its metres per kilo measure rolls received by weight. */
  @IsOptional() @Transform(emptyToNull) @ValidateIf((_, v) => v != null) @IsUUID() designId?:
    string | null;
  /** Company fabric only: where it comes from. */
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v != null)
  @IsIn(['EGYPTIAN', 'TURKISH', 'CHINESE'])
  fabricOrigin?: 'EGYPTIAN' | 'TURKISH' | 'CHINESE' | null;
}

/** What the user has chosen so far for a new variant, to suggest its code. */
export class SuggestCodeQuery {
  @IsOptional() @IsUUID() designId?: string;
  @IsOptional() @IsUUID() colorId?: string;
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsIn(['EGYPTIAN', 'TURKISH', 'CHINESE']) fabricOrigin?:
    'EGYPTIAN' | 'TURKISH' | 'CHINESE';
}

export class UpdateItemDto {
  @NameArOptional(1, 80) variantNameAr?: string;
  @NameEnPatch(1, 80) variantNameEn?: string;
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v != null)
  @Matches(HEX, { message: 'لون غير صالح' })
  colorHex?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(40) designNo?: string | null;
  @IsOptional() @Transform(emptyToNull) @ValidateIf((_, v) => v != null) @IsUUID() colorId?:
    string | null;
  @IsOptional() @Transform(emptyToNull) @ValidateIf((_, v) => v != null) @IsUUID() customerId?:
    string | null;
  /** Fabric: the design it is printed or woven from. Its metres per kilo measure rolls received by weight. */
  @IsOptional() @Transform(emptyToNull) @ValidateIf((_, v) => v != null) @IsUUID() designId?:
    string | null;
  /** Company fabric only: where it comes from. */
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v != null)
  @IsIn(['EGYPTIAN', 'TURKISH', 'CHINESE'])
  fabricOrigin?: 'EGYPTIAN' | 'TURKISH' | 'CHINESE' | null;
}

export class AddSizesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(40)
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value) ? value.map((v) => String(v).trim().toUpperCase()) : value,
  )
  @Matches(/^[A-Z0-9]{1,6}$/, {
    each: true,
    message: 'المقاس أرقام أو حروف إنجليزية بس، زي 48 أو XL',
  })
  sizes!: string[];
}

export class ItemListQuery extends ListQuery {
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsUUID() baseId?: string;
  @IsOptional() @IsString() origin?: string;
  @IsOptional() @IsEnum(TrackingMode) trackingMode?: TrackingMode;
}

export class BaseListQuery extends ListQuery {
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsString() origin?: string;
}

export class MinLevelDto {
  @ValidateIf((_, v) => v !== null) @IsUUID() warehouseId!: string | null;
  @Transform(asString)
  @Matches(/^\d{1,11}(\.\d{1,3})?$/, { message: 'الحد الأدنى رقم غير سالب' })
  minQty!: string;
}

export class SetMinLevelsDto {
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => MinLevelDto)
  levels!: MinLevelDto[];
}

export class SetItemLocationsDto {
  @IsArray() @ArrayMaxSize(200) @IsUUID(undefined, { each: true }) locationIds!: string[];
}
