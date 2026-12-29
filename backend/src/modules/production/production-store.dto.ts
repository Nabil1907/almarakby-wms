import { Transform, Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { CutLineDto, ModelDto, MoveLineDto } from './production-moves.dto';

const textOrNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() || null : value;

/** Whole suits of each size, from dressing to a finished goods store. */
export class SendToStoreDto extends ModelDto {
  @IsUUID() warehouseId!: string;
  @IsOptional() @Transform(textOrNull) @IsString() @MaxLength(500) note?: string | null;
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique((l: MoveLineDto) => l.itemId)
  @ValidateNested({ each: true })
  @Type(() => MoveLineDto)
  lines!: MoveLineDto[];
  /** The sender is also the storekeeper and counted the suits: they enter the store at once. */
  @IsOptional() @IsBoolean() receive?: boolean;
  @IsOptional() @Transform(textOrNull) @IsString() @MaxLength(40) paperSerialNo?: string | null;
}

/** What the storekeeper counted, for every size that was sent. */
export class CountHandoverDto {
  @IsUUID() clientRequestId!: string;
  @IsOptional() @Transform(textOrNull) @IsString() @MaxLength(40) paperSerialNo?: string | null;
  @IsOptional() @Transform(textOrNull) @IsString() @MaxLength(2000) notes?: string | null;
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique((l: CutLineDto) => l.itemId)
  @ValidateNested({ each: true })
  @Type(() => CutLineDto)
  lines!: CutLineDto[];
}
