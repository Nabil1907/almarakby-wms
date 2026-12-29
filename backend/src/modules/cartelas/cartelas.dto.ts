import { Transform } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { cleanName, NameAr, NameEn } from '../../common/names';
import { ITEM_CODE_PATTERN } from '../catalog/catalog.dto';

const clean = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? cleanName(value) : value;
const emptyToNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;
const HEX = /^#[0-9A-Fa-f]{6}$/;

/** The fields sent beside the picture. */
export class MatchCartelaDto {
  @IsOptional() @Transform(clean) @IsString() @MaxLength(40) code?: string;
  /** Fabric of a customer's own. */
  @IsOptional() @Transform(emptyToNull) @ValidateIf((_, v) => v != null) @IsUUID() customerId?:
    string | null;
}

export class CreateCartelaDto extends MatchCartelaDto {
  @Transform(clean)
  @IsString()
  @IsNotEmpty({ message: 'اكتب كود الكارتلة' })
  @MaxLength(40)
  declare code: string;
}

export class CartelaListQuery {
  /** `done`: the ones that have their real item. */
  @IsOptional() @IsIn(['waiting', 'done']) state?: 'waiting' | 'done';
}

export class CompleteCartelaDto {
  @IsUUID() baseId!: string;
  @NameAr(1, 80) variantNameAr!: string;
  @NameEn(1, 80) variantNameEn!: string;
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v != null)
  @Matches(HEX, { message: 'لون غير صالح' })
  colorHex?: string | null;
  /** Left out: the base's next number. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() || undefined : value,
  )
  @Matches(ITEM_CODE_PATTERN, {
    message: 'كود الصنف يجب أن يكون حروفًا إنجليزية كبيرة وأرقامًا وشرطات فقط',
  })
  code?: string;
}

export class LinkCartelaDto {
  @IsUUID() itemId!: string;
}

/** A new item from the receipt: its base, its names and its colour. The rest is the admin's. */
export class AddItemDto {
  @IsUUID() baseId!: string;
  @NameAr(1, 80) variantNameAr!: string;
  @NameEn(1, 80) variantNameEn!: string;
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v != null)
  @Matches(HEX, { message: 'لون غير صالح' })
  colorHex?: string | null;
}
