import { Transform, Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsIn,
  IsOptional,
  IsUUID,
  Matches,
  ValidateNested,
} from 'class-validator';
import { ListQuery } from '../../common/list-query';

export class PricingListQuery extends ListQuery {
  @IsOptional() @IsIn(['waiting', 'priced']) state?: 'waiting' | 'priced';
}

export class PriceLineDto {
  @IsUUID() itemId!: string;
  /** In the invoice currency, for one purchase unit. */
  @Transform(({ value }: { value: unknown }) => (typeof value === 'number' ? String(value) : value))
  @Matches(/^\d{1,11}(\.\d{1,2})?$/, { message: 'السعر غير صالح' })
  unitPricePurchaseUnit!: string;
}

const asText = ({ value }: { value: unknown }) =>
  typeof value === 'number' ? String(value) : value;
const AMOUNT = /^\d{1,11}(\.\d{1,2})?$/;

export class LandedCostDto {
  @Transform(asText) @Matches(AMOUNT, { message: 'مبلغ الشحن غير صالح' }) shippingEgp!: string;
  @Transform(asText) @Matches(AMOUNT, { message: 'مبلغ الجمارك غير صالح' }) customsEgp!: string;
  @IsIn(['BY_VALUE', 'BY_QTY']) method!: 'BY_VALUE' | 'BY_QTY';
}

export class PriceReceiptDto {
  /** The currency of the supplier's invoice; EGP when not given. */
  @IsOptional() @Matches(/^[A-Z]{3}$/) currencyCode?: string;
  /** EGP for one unit of that currency. */
  @IsOptional()
  @Transform(asText)
  @Matches(/^\d{1,8}(\.\d{1,6})?$/, { message: 'سعر الصرف غير صالح' })
  exchangeRate?: string;
  /** Needs `receipts.landed_cost`. Left out, what was entered before stays. */
  @IsOptional() @ValidateNested() @Type(() => LandedCostDto) landed?: LandedCostDto;

  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => PriceLineDto)
  lines!: PriceLineDto[];
}
