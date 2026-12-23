import { CustomerType, WorkshopKind } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { ListQuery } from '../../common/list-query';
import { NameAr, NameArOptional, NameEnOptional } from '../../common/names';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const emptyToNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;

class Base {
  /** Save even though a possible duplicate was found and shown to the user. */
  @IsOptional() @IsBoolean() force?: boolean;
}

export class CreateCustomerDto extends Base {
  @NameAr(2, 120) nameAr!: string;
  @NameEnOptional() nameEn?: string | null;
  @IsEnum(CustomerType) type!: CustomerType;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(30) phone?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(500) notes?: string | null;
  /** This customer brings their own fabric (customer-material store), so they get the next free fabric code. */
  @IsOptional() @IsBoolean() hasCustomerFabric?: boolean;
}
export class UpdateCustomerDto extends Base {
  @NameArOptional(2, 120) nameAr?: string;
  @NameEnOptional() nameEn?: string | null;
  @IsOptional() @IsEnum(CustomerType) type?: CustomerType;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(30) phone?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(500) notes?: string | null;
}

export class CreateSupplierDto extends Base {
  @NameAr(2, 120) nameAr!: string;
  @NameEnOptional() nameEn?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(60) country?: string | null;
  @Transform(trim) @IsString() @MinLength(3) @MaxLength(3) currencyCode!: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(30) phone?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(500) notes?: string | null;
}
export class UpdateSupplierDto extends Base {
  @NameArOptional(2, 120) nameAr?: string;
  @NameEnOptional() nameEn?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(60) country?: string | null;
  @IsOptional() @Transform(trim) @IsString() @MinLength(3) @MaxLength(3) currencyCode?: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(30) phone?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(500) notes?: string | null;
}

export class CreateWorkshopDto extends Base {
  @NameAr(2, 120) nameAr!: string;
  @NameEnOptional() nameEn?: string | null;
  /** A workshop does one job on our pieces; an outside maker gets fabric and makes the pieces. */
  @IsOptional() @IsEnum(WorkshopKind) kind?: WorkshopKind;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(60) jobType?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(30) phone?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(500) notes?: string | null;
}
export class UpdateWorkshopDto extends Base {
  @NameArOptional(2, 120) nameAr?: string;
  @NameEnOptional() nameEn?: string | null;
  /** A workshop does one job on our pieces; an outside maker gets fabric and makes the pieces. */
  @IsOptional() @IsEnum(WorkshopKind) kind?: WorkshopKind;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(60) jobType?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(30) phone?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(500) notes?: string | null;
}

export class CustomerListQuery extends ListQuery {
  @IsOptional() @IsEnum(CustomerType) type?: CustomerType;
}
export class SupplierListQuery extends ListQuery {
  @IsOptional() @IsString() currencyCode?: string;
}
export class WorkshopListQuery extends ListQuery {
  @IsOptional() @IsEnum(WorkshopKind) kind?: WorkshopKind;
}
