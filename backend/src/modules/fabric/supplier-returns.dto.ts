import { Transform, Type } from 'class-transformer';
import {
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
import { DECIMAL_3 } from '../catalog/catalog.dto';

const emptyToNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;
const asString = ({ value }: { value: unknown }) =>
  typeof value === 'number' ? String(value) : value;

const REASONS = ['DEFECT', 'WRONG_COLOR', 'SHORT_LENGTH', 'OTHER'] as const;

export class SupplierReturnLineDto {
  @IsUUID() itemId!: string;
  @IsOptional() @IsUUID() rollId?: string;
  @IsOptional()
  @Transform(asString)
  @Matches(DECIMAL_3, { message: 'الطول غير صالح' })
  length?: string;
  @IsOptional()
  @Transform(asString)
  @Matches(DECIMAL_3, { message: 'الكمية غير صالحة' })
  qty?: string;
  @IsIn(REASONS) reason!: (typeof REASONS)[number];
}

export class CreateSupplierReturnDto {
  @IsUUID() factoryId!: string;
  @IsUUID() warehouseId!: string;
  @IsUUID() supplierId!: string;
  @IsOptional() @IsUUID() relatedDocumentId?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(2000) notes?: string | null;
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SupplierReturnLineDto)
  lines!: SupplierReturnLineDto[];
}

export class DecideSupplierReturnDto {
  @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class SupplierReturnListQuery {
  @IsOptional() @IsUUID() factoryId?: string;
  @IsOptional() @IsUUID() supplierId?: string;
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsNumberString() page?: string;
}
