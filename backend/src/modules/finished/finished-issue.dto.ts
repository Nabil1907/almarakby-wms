import { Transform, Type } from 'class-transformer';
import { IsArray, IsInt, IsObject, IsOptional, IsPositive, IsString, IsUUID, Min, MaxLength, ValidateNested } from 'class-validator';

const emptyToNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);

/** What the set builder would propose right now for one style-color, given current stock. */
export class ProposeBatchDto {
  @IsUUID() warehouseId!: string;
  /** The style-color parent item. */
  @IsUUID() itemId!: string;
  @IsInt() @IsPositive() targetSets!: number;
  @IsOptional() @IsInt() @IsPositive() maxPerSize?: number;
}

/** One style-color's hand-confirmed (or hand-edited) size breakdown on an issue. */
export class FinishedIssueLineDto {
  @IsUUID() salesOrderLineId!: string;
  /** The style-color parent item. */
  @IsUUID() itemId!: string;
  /** For a SETS-unit order line: how many sets this breakdown represents. */
  @IsOptional() @IsInt() @Min(1) sets?: number;
  /** { [size]: pieces }. Always required — pieces are what actually leave stock. */
  @IsObject() sizes!: Record<string, number>;
}

export class CreateFinishedIssueDto {
  @IsUUID() factoryId!: string;
  @IsUUID() warehouseId!: string;
  @IsUUID() salesOrderId!: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(40) recipientDocNo?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(2000) notes?: string | null;
  @IsArray() @ValidateNested({ each: true }) @Type(() => FinishedIssueLineDto) lines!: FinishedIssueLineDto[];
}

export class FinishedIssueListQuery {
  @IsOptional() @IsUUID() factoryId?: string;
  @IsOptional() @IsUUID() salesOrderId?: string;
  @IsOptional() @IsString() page?: string;
}
