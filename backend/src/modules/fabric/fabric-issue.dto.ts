import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsNumberString,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { DECIMAL_3 } from '../catalog/catalog.dto';

const emptyToNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;
const asString = ({ value }: { value: unknown }) =>
  typeof value === 'number' ? String(value) : value;

const KINDS = ['TO_CUTTING', 'SOLD', 'OUTSIDE_MAKER', 'BACK_TO_CUSTOMER'] as const;

export class FabricIssueLineDto {
  @IsUUID() itemId!: string;
  /** A specific roll, whole or partially cut (then `length` is the cut piece, the roll keeps the rest). */
  @IsOptional() @IsUUID() rollId?: string;
  @IsOptional()
  @Transform(asString)
  @Matches(DECIMAL_3, { message: 'الطول غير صالح' })
  length?: string;
  /** Quantity-tracked items (no roll). */
  @IsOptional()
  @Transform(asString)
  @Matches(DECIMAL_3, { message: 'الكمية غير صالحة' })
  qty?: string;
}

export class CreateFabricIssueDto {
  @IsUUID() factoryId!: string;
  @IsUUID() warehouseId!: string;
  @IsIn(KINDS) kind!: (typeof KINDS)[number];
  @ValidateIf((o: CreateFabricIssueDto) => o.kind === 'TO_CUTTING') @IsUUID() seriesId?: string;
  @ValidateIf((o: CreateFabricIssueDto) => o.kind === 'SOLD' || o.kind === 'BACK_TO_CUSTOMER')
  @IsUUID()
  customerId?: string;
  @ValidateIf((o: CreateFabricIssueDto) => o.kind === 'OUTSIDE_MAKER')
  @IsUUID()
  workshopId?: string;
  @IsOptional() @IsUUID() customerFabricOrderId?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(40) paperSerialNo?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(80) recipientDocNo?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(2000) notes?: string | null;
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FabricIssueLineDto)
  lines!: FabricIssueLineDto[];
}

export class DecideFabricIssueDto {
  @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class FabricIssueListQuery {
  @IsOptional() @IsUUID() factoryId?: string;
  @IsOptional() @IsIn(KINDS) kind?: (typeof KINDS)[number];
  @IsOptional() @IsUUID() workshopId?: string;
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsNumberString() page?: string;
}
