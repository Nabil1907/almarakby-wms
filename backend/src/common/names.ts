import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';

/** Trim and collapse repeated spaces. */
export const cleanName = (v: string): string => v.replace(/\s+/g, ' ').trim();

const AR_LETTER = /[ء-يٱ-ۓ]/;
/** English names: letters, digits, spaces and - . , ( ) & / */
const EN_ALLOWED = /^[A-Za-z0-9 \-.,()&/]+$/;

export const isArabicName = (v: string): boolean => AR_LETTER.test(v);
export const isEnglishName = (v: string): boolean => EN_ALLOWED.test(v);

export const NAME_AR_MESSAGE = 'الاسم بالعربي مطلوب ويجب أن يحتوي على حروف عربية';
export const NAME_EN_MESSAGE =
  'English name is required: letters, digits, spaces and - . , ( ) & / only';

const clean = ({ value }: { value: unknown }) => (typeof value === 'string' ? cleanName(value) : value);
const cleanOrNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? cleanName(value) || null : value;

/** Required Arabic name: must contain Arabic letters. */
export const NameAr = (min = 2, max = 120) =>
  applyDecorators(
    Transform(clean),
    IsString({ message: NAME_AR_MESSAGE }),
    MinLength(min, { message: NAME_AR_MESSAGE }),
    MaxLength(max),
    Matches(AR_LETTER, { message: NAME_AR_MESSAGE }),
  );

/** Required English name. */
export const NameEn = (min = 2, max = 120) =>
  applyDecorators(
    Transform(clean),
    IsString({ message: NAME_EN_MESSAGE }),
    MinLength(min, { message: NAME_EN_MESSAGE }),
    MaxLength(max),
    Matches(EN_ALLOWED, { message: NAME_EN_MESSAGE }),
  );

/** Optional English name (customers, suppliers, workshops): empty becomes null. */
export const NameEnOptional = (max = 120) =>
  applyDecorators(
    IsOptional(),
    Transform(cleanOrNull),
    ValidateIf((_, v) => v != null),
    IsString(),
    MaxLength(max),
    Matches(EN_ALLOWED, { message: NAME_EN_MESSAGE }),
  );

/** For PATCH: present means it must be valid. */
export const NameArOptional = (min = 2, max = 120) =>
  applyDecorators(IsOptional(), NameAr(min, max));
export const NameEnPatch = (min = 2, max = 120) => applyDecorators(IsOptional(), NameEn(min, max));
