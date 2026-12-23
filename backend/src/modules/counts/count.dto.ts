import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNumberString,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { PriceField } from '../../common/decorators';
import { DECIMAL_3 } from '../catalog/catalog.dto';

const emptyToNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;
const asString = ({ value }: { value: unknown }) =>
  typeof value === 'number' ? String(value) : value;

export class OpenCountDto {
  @IsUUID() warehouseId!: string;
  /** Left out: everything in the warehouse. */
  @IsOptional() @IsUUID() categoryId?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(2000) notes?: string | null;
}

export class CountLineEntryDto {
  @IsUUID() lineId!: string;
  /** Null clears what was typed. */
  @Transform(asString)
  @ValidateIf((_o, v) => v !== null)
  @Matches(DECIMAL_3, { message: 'الكمية غير صالحة' })
  countedQty!: string | null;
}

export class CountRollEntryDto {
  @IsUUID() rowId!: string;
  @IsBoolean() found!: boolean;
  /** Only when the roll was measured again. */
  @IsOptional()
  @Transform(asString)
  @Matches(DECIMAL_3, { message: 'الطول غير صالح' })
  measuredLength?: string | null;
}

export class SaveCountDto {
  @IsArray()
  @ArrayMaxSize(5000)
  @ValidateNested({ each: true })
  @Type(() => CountLineEntryDto)
  lines!: CountLineEntryDto[];
  @IsArray()
  @ArrayMaxSize(5000)
  @ValidateNested({ each: true })
  @Type(() => CountRollEntryDto)
  rolls!: CountRollEntryDto[];
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(2000) notes?: string | null;
}

export class AddCountItemDto {
  @IsUUID() itemId!: string;
  /** Customer-material warehouses: whose goods they are. */
  @IsOptional() @IsUUID() ownerCustomerId?: string | null;
}

export class DecideCountDto {
  @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class RecountDto {
  @IsString() @MinLength(3) @MaxLength(500) reason!: string;
}

export class CountListQuery {
  @IsOptional() @IsUUID() factoryId?: string;
  @IsOptional() @IsUUID() warehouseId?: string;
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsNumberString() page?: string;
}

export interface CountRollRow {
  id: string;
  rollId: string;
  code: string;
  lot: string | null;
  weightKg: string | null;
  location: string | null;
  toCount: boolean;
  /** The roll left the warehouse while it was being counted, so this count says nothing about it. */
  moved: boolean;
  found: boolean | null;
  measuredLength: string | null;
  /** Only for those who may see what the system has, and never while the count is open. */
  systemLength?: string;
  difference?: string;
}

// @response-dto
export class CountLineDto {
  id!: string;
  factoryId!: string;
  warehouseId!: string;
  kind!: 'ROLL' | 'QUANTITY';
  toCount!: boolean;
  countedQty!: string | null;
  rolls!: CountRollRow[];
  systemQty?: string;
  difference?: string;
  /** What the difference is worth; null when the goods have no cost yet. */
  @PriceField() differenceValueEgp?: string | null;
  [k: string]: unknown;
}
