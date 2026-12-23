import { Prisma } from '@prisma/client';

/** A number in the decimal type rows carry, for code that updates a row it holds in memory. */
export const toDbDecimal = (v: { toString(): string }): Prisma.Decimal =>
  new Prisma.Decimal(v.toString());
