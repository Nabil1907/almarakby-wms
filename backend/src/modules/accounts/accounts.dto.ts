import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';

const asText = ({ value }: { value: unknown }) =>
  typeof value === 'number' ? String(value) : value;
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class AccountListQuery {
  @IsOptional() @IsString() @MaxLength(100) q?: string;
}

export class CreatePaymentDto {
  /** Made by the screen, so pressing twice or a lost answer never records the money twice. */
  @IsUUID() id!: string;
  /** The factory that pays or is paid. */
  @IsUUID() factoryId!: string;
  /** PAYMENT settles the account, REFUND is money going back the other way. */
  @IsIn(['PAYMENT', 'REFUND']) kind!: 'PAYMENT' | 'REFUND';
  @IsIn(['CASH', 'BANK', 'CHEQUE']) method!: 'CASH' | 'BANK' | 'CHEQUE';
  /** The currency of the balance it settles. */
  @Matches(/^[A-Z]{3}$/) currencyCode!: string;
  @Transform(asText)
  @Matches(/^\d{1,11}(\.\d{1,2})?$/, { message: 'المبلغ غير صالح' })
  amount!: string;
  /** EGP for one unit of the currency on the day of the payment. */
  @IsOptional()
  @Transform(asText)
  @Matches(/^\d{1,8}(\.\d{1,6})?$/, { message: 'سعر الصرف غير صالح' })
  exchangeRate?: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) paidOn!: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(80) reference?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) note?: string;
}

export class CancelPaymentDto {
  @Transform(trim) @IsString() @MinLength(3) @MaxLength(300) reason!: string;
}
