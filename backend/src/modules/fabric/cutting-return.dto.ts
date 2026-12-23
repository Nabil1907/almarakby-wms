import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsNumberString,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { DECIMAL_3 } from '../catalog/catalog.dto';

const emptyToNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;
const asString = ({ value }: { value: unknown }) =>
  typeof value === 'number' ? String(value) : value;

export class CuttingReturnRollRowDto {
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(60) lot?: string | null;
  @Transform(asString) @Matches(DECIMAL_3, { message: 'الطول غير صالح' }) actualLength!: string;
}

export class CuttingReturnLineDto {
  @IsUUID() itemId!: string;
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CuttingReturnRollRowDto)
  rolls?: CuttingReturnRollRowDto[];
  @IsOptional()
  @Transform(asString)
  @Matches(DECIMAL_3, { message: 'الكمية غير صالحة' })
  qty?: string;
}

export class CreateCuttingReturnDto {
  @IsUUID() factoryId!: string;
  @IsUUID() warehouseId!: string;
  @IsUUID() seriesId!: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(2000) notes?: string | null;
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CuttingReturnLineDto)
  lines!: CuttingReturnLineDto[];
}

export class CuttingReturnListQuery {
  @IsOptional() @IsUUID() factoryId?: string;
  @IsOptional() @IsUUID() seriesId?: string;
  @IsOptional() @IsNumberString() page?: string;
}
