import { WarehouseKind } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import { CODE_MESSAGE, CODE_PATTERN } from '../../common/errors';
import { NameAr, NameArOptional, NameEn, NameEnPatch } from '../../common/names';

const upper = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;
const emptyToNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;

export class CreateFactoryDto {
  @Transform(upper) @Matches(CODE_PATTERN, { message: CODE_MESSAGE }) code!: string;
  @NameAr(2, 80) nameAr!: string;
  @NameEn(2, 80) nameEn!: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(200) addressAr?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(30) phone?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(200) printHeaderAr?: string | null;
  /** The letter(s) printed before a series number for this factory (e.g. "S" for Warraq's S9). */
  @IsOptional() @Transform(upper) @IsString() @MaxLength(4) seriesPrefix?: string;
  /** The first series number this factory hands out: it carries on from the paper forms. */
  @IsOptional() @IsInt() @Min(1) seriesNextNo?: number;
}

export class UpdateFactoryDto {
  @NameArOptional(2, 80) nameAr?: string;
  @NameEnPatch(2, 80) nameEn?: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(200) addressAr?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(30) phone?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(200) printHeaderAr?: string | null;
  /** The letter(s) printed before a series number for this factory (e.g. "S" for Warraq's S9). */
  @IsOptional() @Transform(upper) @IsString() @MaxLength(4) seriesPrefix?: string;
  /** The next series number this factory will hand out. Never move it backward — that would
   *  reissue a series number already printed on a paper form. */
  @IsOptional() @IsInt() @Min(1) seriesNextNo?: number;
}

export class CreateWarehouseDto {
  @IsUUID() factoryId!: string;
  @Transform(upper) @Matches(CODE_PATTERN, { message: CODE_MESSAGE }) code!: string;
  @NameAr(2, 80) nameAr!: string;
  @NameEn(2, 80) nameEn!: string;
  @IsEnum(WarehouseKind) kind!: WarehouseKind;
  @IsOptional() @IsBoolean() isDamaged?: boolean;
}

export class UpdateWarehouseDto {
  @NameArOptional(2, 80) nameAr?: string;
  @NameEnPatch(2, 80) nameEn?: string;
  @IsOptional() @IsEnum(WarehouseKind) kind?: WarehouseKind;
  @IsOptional() @IsBoolean() isDamaged?: boolean;
  @IsOptional() @IsUUID() factoryId?: string;
}

export class CreateLocationDto {
  @IsUUID() warehouseId!: string;
  @Transform(upper) @Matches(CODE_PATTERN, { message: CODE_MESSAGE }) code!: string;
  @NameAr(1, 80) nameAr!: string;
  @NameEn(1, 80) nameEn!: string;
}

export class UpdateLocationDto {
  @NameArOptional(1, 80) nameAr?: string;
  @NameEnPatch(1, 80) nameEn?: string;
}
