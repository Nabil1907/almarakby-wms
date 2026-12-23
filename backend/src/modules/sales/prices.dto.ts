import { Transform } from 'class-transformer';
import { IsEnum, IsISO8601, IsOptional, IsString, IsUUID, Matches } from 'class-validator';

const asString = ({ value }: { value: unknown }) => (typeof value === 'number' ? String(value) : value);
export const PRICE = /^\d{1,10}(\.\d{1,2})?$/;
const PRICE_MSG = 'السعر يجب أن يكون رقمًا موجبًا بحد أقصى رقمين بعد العلامة العشرية';

export class SetPriceDto {
  @IsUUID() itemId!: string;
  @IsEnum(['WHOLESALE', 'RETAIL', 'CORPORATE', 'BRANCH']) customerType!: 'WHOLESALE' | 'RETAIL' | 'CORPORATE' | 'BRANCH';
  @Transform(asString) @Matches(PRICE, { message: PRICE_MSG }) unitPrice!: string;
  @IsOptional() @IsISO8601() effectiveFrom?: string;
}

export class PriceListQuery {
  @IsOptional() @IsUUID() itemId?: string;
  @IsOptional() @IsEnum(['WHOLESALE', 'RETAIL', 'CORPORATE', 'BRANCH']) customerType?: string;
  @IsOptional() @IsString() page?: string;
}
