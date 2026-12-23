import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';

/** Throw sites give Arabic text; an English text is optional (errors.en.ts has one per code). */
const body = (code: string, message: string, details?: unknown, messageEn?: string) => ({
  code,
  message,
  ...(messageEn ? { messageEn } : {}),
  ...(details !== undefined ? { details } : {}),
});

/** A field that can no longer change because the record is used by stock or documents. */
export function fieldLocked(fields: string[], what: string, whatEn?: string): ConflictException {
  return new ConflictException(
    body(
      'FIELD_LOCKED',
      `لا يمكن تعديل ${what} لأن السجل مستخدم في حركات مخزون أو مستندات`,
      { fields },
      whatEn ? `${whatEn} cannot be changed because the record is used by stock movements or documents` : undefined,
    ),
  );
}

export const conflict = (code: string, message: string, details?: unknown, messageEn?: string) =>
  new ConflictException(body(code, message, details, messageEn));

export const badRequest = (code: string, message: string, details?: unknown, messageEn?: string) =>
  new BadRequestException(body(code, message, details, messageEn));

export const notFound = (message: string, messageEn?: string) =>
  new NotFoundException(body('NOT_FOUND', message, undefined, messageEn));

/** Codes are ASCII, upper case, and never change after creation. */
export const CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{0,23}$/;
export const CODE_MESSAGE = 'الكود يجب أن يكون حروفًا إنجليزية كبيرة وأرقامًا فقط';
