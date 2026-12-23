import { Transform, Type } from 'class-transformer';
import { IsArray, IsOptional, IsString, IsUUID, Matches, MaxLength, ValidateNested } from 'class-validator';
import { DECIMAL_3 } from '../catalog/catalog.dto';

const emptyToNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);

/** One size SKU's quantity on a finished-goods receipt line. */
export class FinishedReceiptSizeRowDto {
  @IsUUID() itemId!: string;
  @Matches(DECIMAL_3, { message: 'الكمية غير صالحة' }) qty!: string;
}

export class CreateFinishedReceiptDto {
  @IsUUID() factoryId!: string;
  @IsUUID() warehouseId!: string;
  @IsUUID() seriesId!: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(40) paperSerialNo?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(2000) notes?: string | null;
  @IsArray() @ValidateNested({ each: true }) @Type(() => FinishedReceiptSizeRowDto) lines!: FinishedReceiptSizeRowDto[];
}

export class FinishedReceiptListQuery {
  @IsOptional() @IsUUID() factoryId?: string;
  @IsOptional() @IsUUID() seriesId?: string;
  @IsOptional() @IsString() page?: string;
}
