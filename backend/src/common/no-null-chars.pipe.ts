import type { ArgumentMetadata, PipeTransform } from '@nestjs/common';
import { badRequest } from './errors';

const hasNull = (value: unknown): boolean =>
  typeof value === 'string'
    ? value.includes('\0')
    : typeof value === 'object' && value !== null && Object.values(value).some(hasNull);

/** PostgreSQL text cannot hold the null character, which a scanner or a paste can bring: a 400, not a 500. */
export class NoNullCharsPipe implements PipeTransform {
  transform(value: unknown, { type }: ArgumentMetadata) {
    // 'custom' is what our own decorators give, uploaded files included.
    if (type !== 'custom' && hasNull(value))
      throw badRequest(
        'INVALID_CHARACTER',
        'فيه حرف مش مقروء في اللي اتكتب. امسحه واكتبه تاني',
        undefined,
        'The text has an unreadable character. Delete it and type it again',
      );
    return value;
  }
}
