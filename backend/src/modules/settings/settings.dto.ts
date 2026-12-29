import { Transform } from 'class-transformer';
import { NameAr, NameArOptional, NameEn, NameEnPatch } from '../../common/names';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const upper = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;
const asString = ({ value }: { value: unknown }) =>
  typeof value === 'number' ? String(value) : value;
const RATE = /^\d{1,8}(\.\d{1,6})?$/;
const RATE_MSG = 'السعر يجب أن يكون رقمًا موجبًا بحد أقصى 6 أرقام بعد العلامة العشرية';

export class CreateCurrencyDto {
  @Transform(upper)
  @Matches(/^[A-Z]{3}$/, { message: 'كود العملة 3 حروف إنجليزية كبيرة' })
  code!: string;
  @NameAr(2, 60) nameAr!: string;
  @NameEn(2, 60) nameEn!: string;
  @Transform(asString) @Matches(RATE, { message: RATE_MSG }) defaultRate!: string;
}

export class UpdateCurrencyDto {
  @NameArOptional(2, 60) nameAr?: string;
  @NameEnPatch(2, 60) nameEn?: string;
  @IsOptional() @Transform(asString) @Matches(RATE, { message: RATE_MSG }) defaultRate?: string;
}

export class UpdateSettingsDto {
  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'الوقت بصيغة HH:mm' })
  'notifications.dailySummaryTime'?: string;
  @IsOptional() @IsInt() @Min(1) @Max(720) 'approvals.escalateAfterHours'?: number;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(120) 'company.nameAr'?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(40) 'company.taxId'?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(40) 'company.commercialRegister'?: string;
  /** Roll label size in millimetres (default 50 × 30). */
  @IsOptional() @IsInt() @Min(20) @Max(200) 'labels.widthMm'?: number;
  @IsOptional() @IsInt() @Min(15) @Max(200) 'labels.heightMm'?: number;
  @IsOptional() @IsInt() @Min(0) @Max(600) 'auth.refreshGraceSeconds'?: number;
  /** A roll measured more than this % off the supplier's length needs the submitter to confirm. */
  @IsOptional() @IsInt() @Min(0) @Max(100) 'receipts.lengthWarnPercent'?: number;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(120) 'company.legalNameAr'?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(120) 'company.legalNameEn'?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(60) 'company.brandLine'?: string;
  /** JSON-encoded `{ labelAr, labelEn }[]`; validated structurally in `SettingsService`. */
  @IsOptional() @IsString() @MaxLength(2000) 'print.copies.RECEIPT'?: string;
  @IsOptional() @IsString() @MaxLength(2000) 'print.copies.ISSUE'?: string;
  @IsOptional() @IsString() @MaxLength(2000) 'print.copies.FABRIC_ISSUE'?: string;
  @IsOptional() @IsString() @MaxLength(2000) 'print.copies.INVOICE'?: string;
  @IsOptional() @IsString() @MaxLength(2000) 'print.copies.DELIVERY_NOTE'?: string;
  @IsOptional() @IsString() @MaxLength(2000) 'print.copies.FINISHED_RECEIPT'?: string;
  @IsOptional() @IsString() @MaxLength(2000) 'print.copies.TRANSFER'?: string;
  @IsOptional() @IsString() @MaxLength(2000) 'print.copies.PRODUCTION_CARD'?: string;
  @IsOptional() @IsString() @MaxLength(2000) 'print.copies.PRODUCTION_WEEKLY'?: string;
  @IsOptional() @IsBoolean() 'pilot.requirePaperSerial'?: boolean;
  @IsOptional() @IsBoolean() 'customerAccounts.enabled'?: boolean;
}
