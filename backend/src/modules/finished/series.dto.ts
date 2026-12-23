import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  ValidateNested,
} from 'class-validator';

const emptyToNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;

export class SeriesPlanLineDto {
  @IsUUID() itemId!: string;
  @IsInt() @Min(0) plannedQty!: number;
}

export class OpenSeriesDto {
  @IsUUID() factoryId!: string;
  @IsOptional() @IsUUID() customerId?: string | null;
  /** When set, this series is cut from that customer fabric order and reuses its number
   *  (Sprint 6, section 2) instead of taking a fresh one. */
  @IsOptional() @IsUUID() customerFabricOrderId?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() notes?: string | null;
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SeriesPlanLineDto)
  plan?: SeriesPlanLineDto[];
}

export class SetSeriesPlanDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SeriesPlanLineDto)
  plan!: SeriesPlanLineDto[];
}

export class RecordVarianceDto {
  @IsUUID() itemId!: string;
  @IsIn(['STILL_IN_PRODUCTION', 'CUTTING_WASTE', 'PRODUCTION_WASTE', 'OTHER', 'FABRIC_CONSUMED'])
  reason!: string;
  /** Pieces are whole; fabric written off (FABRIC_CONSUMED) is in metres, so it may have decimals. */
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) qty!: number;
  @IsOptional() @Transform(emptyToNull) @IsString() note?: string | null;
}

export class SeriesListQuery {
  @IsOptional() @IsUUID() factoryId?: string;
  @IsOptional() @IsIn(['open', 'closed']) status?: 'open' | 'closed';
  @IsOptional() @IsIn(['true', 'false']) hasUnexplained?: string;
}
