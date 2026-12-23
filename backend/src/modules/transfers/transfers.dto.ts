import { Transform, Type } from 'class-transformer';
import { IsArray, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, ValidateNested } from 'class-validator';
import { DECIMAL_3 } from '../catalog/catalog.dto';

const emptyToNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);
const asString = ({ value }: { value: unknown }) => (typeof value === 'number' ? String(value) : value);

export class TransferLineDto {
  @IsUUID() itemId!: string;
  @IsOptional() @IsUUID() rollId?: string;
  @IsOptional() @Transform(asString) @Matches(DECIMAL_3, { message: 'الكمية غير صالحة' }) qty?: string;
}

export class CreateTransferDto {
  @IsUUID() factoryId!: string;
  @IsUUID() warehouseId!: string;
  @IsUUID() toWarehouseId!: string;
  @IsOptional() @IsUUID() seriesId?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(80) driver?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(80) vehicle?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(500) reason?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(2000) notes?: string | null;
  @IsArray() @ValidateNested({ each: true }) @Type(() => TransferLineDto) lines!: TransferLineDto[];
}

export class DecideTransferDto {
  @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class ReceiveTransferRollDto {
  @IsUUID() rollId!: string;
  @IsOptional() @Transform(asString) @Matches(DECIMAL_3, { message: 'الطول المستلم غير صالح' }) receivedLength?: string;
  @IsOptional() @IsUUID() locationId?: string | null;
}

export class ReceiveTransferItemDto {
  @IsUUID() itemId!: string;
  @Transform(asString) @Matches(DECIMAL_3, { message: 'الكمية المستلمة غير صالحة' }) qty!: string;
}

export class ReceiveTransferDto {
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ReceiveTransferRollDto) rolls?: ReceiveTransferRollDto[];
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ReceiveTransferItemDto) items?: ReceiveTransferItemDto[];
}

export class ResolveTransferDiffDto {
  /** The document line (quantity diffs) or document-line-roll row (roll diffs) being resolved. */
  @IsOptional() @IsUUID() lineId?: string;
  @IsOptional() @IsUUID() rollRowId?: string;
  @IsIn(['FOUND_LATER', 'LOST', 'SENT_BACK']) decision!: 'FOUND_LATER' | 'LOST' | 'SENT_BACK';
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(500) reason?: string | null;
}
