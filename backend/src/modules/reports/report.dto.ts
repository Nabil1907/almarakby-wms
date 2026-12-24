import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export class ReportQuery {
  @IsOptional() @IsUUID() factoryId?: string;
  @IsOptional() @IsUUID() warehouseId?: string;
  /** Days in Cairo, both included. */
  @IsOptional() @Matches(DAY) from?: string;
  @IsOptional() @Matches(DAY) to?: string;
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  /** Slow stock: nothing issued for this many days. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(3650) days?: number;
  /** The language of the Excel file. */
  @IsOptional() @IsEnum(['ar', 'en']) lang?: 'ar' | 'en';
}
