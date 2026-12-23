import {
  IsBoolean,
  IsBooleanString,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { RollStatus } from '@prisma/client';
import { PriceField } from '../../common/decorators';
import { ListQuery } from '../../common/list-query';
import { DECIMAL_3 } from '../catalog/catalog.dto';

/**
 * Response classes. Only class instances are masked by PriceMaskInterceptor, so every payload that
 * carries a cost or a value is built with `make(Class, data)`; the @PriceField() properties disappear
 * from the JSON unless the caller holds `prices.view` in the object's warehouse/factory scope.
 */
export const make = <T extends object>(
  Cls: new () => T,
  data: Partial<T> & Record<string, unknown>,
): T => Object.assign(new Cls(), data);

// @response-dto
export class StockRowDto {
  @PriceField() value?: string;
  @PriceField() valueComplete?: boolean;
  [k: string]: unknown;
}
// @response-dto
export class FactoryValueDto {
  factoryId!: string;
  @PriceField() value?: string;
  @PriceField() valueComplete?: boolean;
  @PriceField() unpricedItems?: number;
  [k: string]: unknown;
}
// @response-dto
export class WarehouseBalanceDto {
  warehouseId!: string;
  factoryId!: string;
  @PriceField() value?: string;
  @PriceField() valueComplete?: boolean;
  [k: string]: unknown;
}
// @response-dto
export class RollDto {
  warehouseId!: string;
  factoryId!: string;
  @PriceField() unitCostEgp?: string | null;
  [k: string]: unknown;
}
// @response-dto
export class MovementDto {
  warehouseId!: string;
  factoryId!: string;
  @PriceField() unitCostEgp?: string | null;
  [k: string]: unknown;
}
// @response-dto
export class DraftLineDto {
  warehouseId!: string;
  @PriceField() unitCostEgp?: string | null;
  [k: string]: unknown;
}

export class StockQuery extends ListQuery {
  @IsOptional() @IsUUID() factoryId?: string;
  @IsOptional() @IsUUID() warehouseId?: string;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsBooleanString() belowMin?: string;
  @IsOptional() @IsIn(['base']) groupBy?: 'base';
}

export class RollQuery extends ListQuery {
  @IsOptional() @IsUUID() itemId?: string;
  @IsOptional() @IsUUID() warehouseId?: string;
  @IsOptional() @IsUUID() factoryId?: string;
  @IsOptional() @IsEnum(RollStatus) status?: RollStatus;
  @IsOptional() @IsBooleanString() remnant?: string;
  /** Weighed rolls that have no length yet. */
  @IsOptional() @IsBooleanString() lengthPending?: string;
  /** A customer id (customer material), `none` for company stock only, or `unknown` for unclassified fabric. */
  @IsOptional() @IsString() owner?: string;
}

export class MovesQuery extends ListQuery {
  @IsOptional() @IsUUID() itemId?: string;
  @IsOptional() @IsUUID() warehouseId?: string;
  @IsOptional() @IsUUID() factoryId?: string;
  @IsOptional() @IsUUID() documentId?: string;
  @IsOptional() @IsUUID() rollId?: string;
  @IsOptional() @IsString() type?: string;
  @IsOptional() @IsString() from?: string;
  @IsOptional() @IsString() to?: string;
  @IsOptional() @IsIn(['xlsx']) export?: 'xlsx';
}

export class RollLengthDto {
  @Transform(({ value }: { value: unknown }) => (typeof value === 'number' ? String(value) : value))
  @Matches(DECIMAL_3, { message: 'الطول غير صالح' })
  length!: string;
}

export class RemnantDto {
  @IsBoolean() on!: boolean;
}
