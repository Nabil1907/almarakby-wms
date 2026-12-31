import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { ProductionPart } from '../../common/enums';

const textOrNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() || null : value;

/** Any day of the week that is wanted. */
class WeekQuery {
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsISO8601({ strict: true }) week?: string;
}

export class OutputSummaryQuery extends WeekQuery {
  @IsOptional() @IsUUID() factoryId?: string;
}

export class WeeklySheetQuery extends WeekQuery {
  @IsUUID() factoryId!: string;
  @IsUUID() stageId!: string;
  @IsIn(Object.values(ProductionPart)) part!: keyof typeof ProductionPart;
  /** The model whose sheet is open; without it, the first one. */
  @IsOptional() @IsUUID() seriesId?: string;
  @IsOptional() @IsUUID() itemId?: string;
}

export class WeeklyPrintQuery extends WeekQuery {
  @IsUUID() factoryId!: string;
  @IsUUID() stageId!: string;
  /** Empty boxes, to be written by hand. */
  @IsOptional() @IsIn(['1']) blank?: '1';
}

/** So many pieces off one craftsman. */
export class OutputTakeDto {
  @IsUUID() workerId!: string;
  @IsInt() @Min(1) @Max(100_000) qty!: number;
}

export class OutputLineDto {
  /** The size SKU. */
  @IsUUID() itemId!: string;
  /** All that the machine made of it in the week, not what is new. */
  @IsInt() @Min(0) @Max(100_000) qty!: number;
  /** For a lower number on a box that several craftsmen worked on: whose pieces go. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ArrayUnique((t: OutputTakeDto) => t.workerId)
  @ValidateNested({ each: true })
  @Type(() => OutputTakeDto)
  takeFrom?: OutputTakeDto[];
}

export class SaveOutputDto {
  @IsUUID() clientRequestId!: string;
  @IsUUID() workstationId!: string;
  @IsUUID() stepId!: string;
  @IsUUID() seriesId!: string;
  /** The style-colour. */
  @IsUUID() itemId!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsISO8601({ strict: true }) week!: string;
  @IsOptional() @Transform(textOrNull) @IsString() @MaxLength(500) reason?: string | null;
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique((l: OutputLineDto) => l.itemId)
  @ValidateNested({ each: true })
  @Type(() => OutputLineDto)
  lines!: OutputLineDto[];
}

export class SetWorkerDto {
  /** Null takes whoever is on the machine off it. */
  @ValidateIf((d: SetWorkerDto) => d.workerId !== null)
  @IsUUID()
  workerId!: string | null;
}
