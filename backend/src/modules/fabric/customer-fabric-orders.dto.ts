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

export class CustomerFabricOrderLineDto {
  @IsUUID() itemId!: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(40) supplierColorNo?: string | null;
  @IsOptional()
  @Transform(asString)
  @Matches(DECIMAL_3, { message: 'المتر المتوقع غير صالح' })
  expectedMeters?: string | null;
}

export class CreateCustomerFabricOrderDto {
  @IsUUID() factoryId!: string;
  @IsUUID() customerId!: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(120) model?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(2000) notes?: string | null;
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CustomerFabricOrderLineDto)
  lines!: CustomerFabricOrderLineDto[];
}

export class CustomerFabricOrderListQuery {
  @IsOptional() @IsUUID() factoryId?: string;
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsString() status?: 'OPEN' | 'CLOSED';
  @IsOptional() @IsNumberString() page?: string;
}
