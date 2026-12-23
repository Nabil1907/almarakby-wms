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
import { DECIMAL_3 } from '../../catalog/catalog.dto';

const emptyToNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;
const asString = ({ value }: { value: unknown }) =>
  typeof value === 'number' ? String(value) : value;

export class ReclassificationLineDto {
  @IsUUID() fromItemId!: string;
  @IsUUID() toItemId!: string;
  /** A specific roll, moved whole. */
  @IsOptional() @IsUUID() rollId?: string;
  /** A quantity-tracked item, moved by amount. */
  @IsOptional()
  @Transform(asString)
  @Matches(DECIMAL_3, { message: 'الكمية غير صالحة' })
  qty?: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(500) reason?: string | null;
}

export class CreateReclassificationDto {
  @IsUUID() factoryId!: string;
  @IsUUID() warehouseId!: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(2000) notes?: string | null;
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ReclassificationLineDto)
  lines!: ReclassificationLineDto[];
}

export class DecideReclassificationDto {
  @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class ReclassificationListQuery {
  @IsOptional() @IsUUID() factoryId?: string;
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsNumberString() page?: string;
}
