import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsNumberString,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { PriceField } from '../../common/decorators';
import { DECIMAL_3 } from '../catalog/catalog.dto';

const emptyToNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;
const asString = ({ value }: { value: unknown }) =>
  typeof value === 'number' ? String(value) : value;

export const CUSTOMER_RETURN_REASONS = [
  'DEFECT',
  'WRONG_SIZE',
  'WRONG_COLOR',
  'NOT_ORDERED',
  'OTHER',
] as const;
export const SCRAP_REASONS = ['TORN', 'STAINED', 'WATER', 'LEFTOVER', 'OTHER'] as const;

class MovedDto {
  /** Rolls: how much of the roll. Scrap may leave it out: the whole roll. */
  @IsOptional()
  @Transform(asString)
  @Matches(DECIMAL_3, { message: 'الطول غير صالح' })
  length?: string;
  @IsOptional()
  @Transform(asString)
  @Matches(DECIMAL_3, { message: 'الكمية غير صالحة' })
  qty?: string;
}

export class CustomerReturnLineDto extends MovedDto {
  /** The issue line the goods were sold on. */
  @IsUUID() sourceLineId!: string;
  /** Fabric: the sold roll this piece was cut from. */
  @IsOptional() @IsUUID() sourceRollId?: string;
  @IsIn(CUSTOMER_RETURN_REASONS) reason!: (typeof CUSTOMER_RETURN_REASONS)[number];
}

export class CreateCustomerReturnDto {
  @IsUUID() issueDocumentId!: string;
  /** Where the goods go: a normal warehouse, or one for damaged goods. */
  @IsUUID() warehouseId!: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(2000) notes?: string | null;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => CustomerReturnLineDto)
  lines!: CustomerReturnLineDto[];
}

export class ScrapLineDto extends MovedDto {
  @IsUUID() itemId!: string;
  @IsOptional() @IsUUID() rollId?: string;
  /** Quantities in a customer-material warehouse: whose they are. A roll knows its owner. */
  @IsOptional() @IsUUID() ownerCustomerId?: string | null;
  @IsIn(SCRAP_REASONS) reason!: (typeof SCRAP_REASONS)[number];
}

export class CreateScrapDto {
  @IsUUID() warehouseId!: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(2000) notes?: string | null;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => ScrapLineDto)
  lines!: ScrapLineDto[];
}

export class DecideGoodsNoteDto {
  @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class GoodsNoteListQuery {
  @IsOptional() @IsUUID() factoryId?: string;
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsNumberString() page?: string;
}

export class SoldIssueQuery {
  /** The customer's name, or the number of the issue. */
  @IsOptional() @IsString() @MaxLength(100) q?: string;
}

// @response-dto
export class GoodsNoteValueDto {
  factoryId?: string;
  warehouseId?: string;
  /** What the goods cost us; null while some of them have no cost. */
  @PriceField() costValueEgp?: string | null;
  /** Customer returns: what the customer was billed for them; null when there is no invoice. */
  @PriceField() salesValueEgp?: string | null;
}
