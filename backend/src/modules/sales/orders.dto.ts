import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Min, ValidateIf, ValidateNested } from 'class-validator';

const emptyToNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);

export class OrderLineDto {
  @IsUUID() itemId!: string;
  @IsIn(['SETS', 'PIECES']) unit!: 'SETS' | 'PIECES';
  @ValidateIf((o: OrderLineDto) => o.unit === 'SETS') @IsInt() @Min(1) qtySets?: number;
  /** unit = PIECES: `{ [size]: qty }`. */
  @ValidateIf((o: OrderLineDto) => o.unit === 'PIECES') @IsObject() qtyPiecesBySize?: Record<string, number>;
  @IsOptional() @Transform(emptyToNull) @IsString() note?: string | null;
}

export class CreateOrderDto {
  @IsUUID() customerId!: string;
  @IsOptional() @Transform(emptyToNull) @IsString() notes?: string | null;
  @ValidateNested({ each: true }) @Type(() => OrderLineDto) lines!: OrderLineDto[];
}

export class UpdateOrderDto extends CreateOrderDto {}

export class CloseOrderDto {
  @IsString() reason!: string;
}

export class OrderListQuery {
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsIn(['OPEN', 'PARTIAL', 'FULFILLED', 'CLOSED', 'CANCELLED']) status?: string;
  @IsOptional() @IsString() page?: string;
}
