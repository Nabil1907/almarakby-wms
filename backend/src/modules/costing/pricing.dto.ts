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
  /** EGP for one purchase unit. */
  @Transform(({ value }: { value: unknown }) => (typeof value === 'number' ? String(value) : value))
  @Matches(/^\d{1,11}(\.\d{1,2})?$/, { message: 'السعر غير صالح' })
  unitPricePurchaseUnit!: string;
}

export class PriceReceiptDto {
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => PriceLineDto)
  lines!: PriceLineDto[];
}
