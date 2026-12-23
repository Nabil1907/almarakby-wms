import { Prisma } from '@prisma/client';

/** True when a write failed because the value is already taken (a unique index). */
export function isUniqueViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
}
