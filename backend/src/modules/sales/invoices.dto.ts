import { Transform, Type } from 'class-transformer';
import { IsArray, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength, ValidateNested } from 'class-validator';
import { PRICE } from './prices.dto';

const PRICE_MSG = 'السعر يجب أن يكون رقمًا موجبًا بحد أقصى رقمين بعد العلامة العشرية';
const asString = ({ value }: { value: unknown }) => (typeof value === 'number' ? String(value) : value);

/** Pieces come from the issue itself, never typed by hand — only the price is entered here. */
export class InvoiceLineDto {
  @IsUUID() itemId!: string;
  @Transform(asString) @Matches(PRICE, { message: PRICE_MSG }) unitPrice!: string;
}

export class CreateInvoiceDto {
  @IsUUID() issueDocumentId!: string;
  @IsArray() @ValidateNested({ each: true }) @Type(() => InvoiceLineDto) lines!: InvoiceLineDto[];
}

export class CancelInvoiceDto {
  @IsString() @MinLength(3) @MaxLength(500) reason!: string;
}

export class InvoiceListQuery {
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsUUID() salesOrderId?: string;
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsString() page?: string;
}
