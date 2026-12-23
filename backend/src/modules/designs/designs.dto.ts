import { Transform } from 'class-transformer';
import { IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';
import { DECIMAL_6 } from '../catalog/catalog.dto';
import { ListQuery } from '../../common/list-query';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const asString = ({ value }: { value: unknown }) => (typeof value === 'number' ? String(value) : value);
const emptyToNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);

export class ResolveDesignDto {
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(60) supplierDesignNo!: string;
  @IsOptional() @IsUUID() supplierId?: string | null;
}

export class UpdateDesignDto {
  @IsOptional() @Transform(emptyToNull) @Transform(asString) @Matches(DECIMAL_6, { message: 'معامل التحويل (متر لكل كجم) غير صالح' }) metersPerKg?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(500) notes?: string | null;
}

export class DesignListQuery extends ListQuery {}
