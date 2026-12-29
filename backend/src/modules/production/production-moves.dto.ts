import { Transform, Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { ProductionPart } from '../../common/enums';

type Part = keyof typeof ProductionPart;

const text = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : value;
const textOrNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() || null : value;

const REASON = 'اكتب السبب';

export class BoardQuery {
  @IsOptional() @IsUUID() factoryId?: string;
}

/** A style-colour of a series, and the id of this press of the button. */
export class ModelDto {
  @IsUUID() seriesId!: string;
  @IsUUID() itemId!: string;
  @IsUUID() clientRequestId!: string;
}

export class MoveLineDto {
  /** The size SKU. */
  @IsUUID() itemId!: string;
  @IsInt() @Min(1) @Max(100_000) qty!: number;
}

export class CutLineDto {
  @IsUUID() itemId!: string;
  @IsInt() @Min(0) @Max(100_000) qty!: number;
}

export class StartDto extends ModelDto {}

class PartMoveDto extends ModelDto {
  @IsIn(Object.values(ProductionPart)) part!: Part;
}

export class HandOverDto extends PartMoveDto {
  @IsUUID() fromStageId!: string;
  @IsUUID() toStageId!: string;
  @IsUUID() supervisorId!: string;
  @IsOptional() @Transform(textOrNull) @IsString() @MaxLength(500) note?: string | null;
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique((l: MoveLineDto) => l.itemId)
  @ValidateNested({ each: true })
  @Type(() => MoveLineDto)
  lines!: MoveLineDto[];
}

export class WasteDto extends PartMoveDto {
  @IsUUID() stageId!: string;
  @Transform(text)
  @IsString({ message: REASON })
  @MinLength(2, { message: REASON })
  @MaxLength(500)
  note!: string;
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique((l: MoveLineDto) => l.itemId)
  @ValidateNested({ each: true })
  @Type(() => MoveLineDto)
  lines!: MoveLineDto[];
}

/** The cut count of each size as it really is, not the difference. */
export class CutCountDto extends PartMoveDto {
  @IsOptional() @Transform(textOrNull) @IsString() @MaxLength(500) note?: string | null;
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique((l: CutLineDto) => l.itemId)
  @ValidateNested({ each: true })
  @Type(() => CutLineDto)
  lines!: CutLineDto[];
}

export class UndoDto {
  @Transform(text)
  @IsString({ message: REASON })
  @MinLength(2, { message: REASON })
  @MaxLength(500)
  reason!: string;
}
