import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { DECIMAL_3 } from '../catalog/catalog.dto';

const asString = ({ value }: { value: unknown }) => (typeof value === 'number' ? String(value) : value);
const emptyToNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);

export class ReceiptRollRowDto {
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(60) lot?: string | null;
  @IsOptional() @Transform(asString) @Matches(DECIMAL_3, { message: 'طول المورد غير صالح' }) supplierLength?: string | null;
  /** Either a measured length or a weight in kg (Sprint 5, 0b.6) — exactly one is required; see assertRollLengthOrWeight. */
  @IsOptional() @Transform(asString) @Matches(DECIMAL_3, { message: 'الطول المقاس غير صالح' }) actualLength?: string;
  @IsOptional() @Transform(asString) @Matches(DECIMAL_3, { message: 'الوزن غير صالح' }) weightKg?: string;
  @IsOptional() @IsUUID() locationId?: string | null;
}

export class ReceiptLineDto {
  @IsUUID() itemId!: string;
  @IsOptional() @IsUUID() locationId?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(500) notes?: string | null;

  // Roll-tracked items.
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ReceiptRollRowDto) rolls?: ReceiptRollRowDto[];

  // Quantity-tracked items (purchase unit; converted to stock units with common/units.ts).
  @IsOptional() @Transform(asString) @Matches(DECIMAL_3, { message: 'كمية الفاتورة غير صالحة' }) qtyInvoicedPurchaseUnit?: string;
  @IsOptional() @Transform(asString) @Matches(DECIMAL_3, { message: 'الكمية المعدودة غير صالحة' }) qtyActualPurchaseUnit?: string;
}

export class CreateReceiptDto {
  @IsUUID() factoryId!: string;
  @IsUUID() warehouseId!: string;
  @IsOptional() @IsUUID() supplierId?: string | null;
  @IsOptional() @IsUUID() customerId?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(80) supplierInvoiceNo?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(80) containerNo?: string | null;
  /** The red serial number from the paper book, while paper and system run side by side. */
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(40) paperSerialNo?: string | null;
  /** رقم إذن المورد: the supplier's own delivery-note number. */
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(80) supplierDeliveryNo?: string | null;
  /** The customer fabric order this receipt is against, if any. Sprint 6, section 2. */
  @IsOptional() @IsUUID() customerFabricOrderId?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(2000) notes?: string | null;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ReceiptLineDto) lines?: ReceiptLineDto[];
}

export class UpdateReceiptDto extends CreateReceiptDto {}

export class SubmitReceiptDto {
  /** "استلام تاني على نفس الفاتورة": acknowledges and overrides the duplicate-invoice check. */
  @IsOptional() @IsBoolean() duplicateInvoiceOverride?: boolean;
  @ValidateIf((o: SubmitReceiptDto) => !!o.duplicateInvoiceOverride) @IsString() @MaxLength(500) duplicateInvoiceReason?: string;
  /** Confirms a roll measured far from the supplier's length is not a typo. */
  @IsOptional() @IsBoolean() lengthWarningAcknowledged?: boolean;
}

export class ReturnReceiptDto {
  @IsString() @MaxLength(500) reason!: string;
}

export class ShortageDecisionDto {
  @IsString() decision!: 'ACCEPT' | 'CLAIM_SUPPLIER';
  @ValidateIf((o: ShortageDecisionDto) => o.decision === 'CLAIM_SUPPLIER') @IsOptional() @IsString() @MaxLength(1000) claimNote?: string;
}

export class ReverseReceiptDto {
  @IsString() @MaxLength(500) reason!: string;
}

export class ReceiptListQuery {
  @IsOptional() @IsUUID() factoryId?: string;
  @IsOptional() @IsUUID() warehouseId?: string;
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsUUID() supplierId?: string;
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsString() q?: string;
  @IsOptional() @IsString() page?: string;
}
