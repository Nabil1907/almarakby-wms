import type { Prisma } from '@prisma/client';

/** `TW` + 7 → `TW-07`; the 100th variant is `TW-100` (2 digits, 3 after 99). */
export const formatVariantCode = (baseCode: string, n: number) =>
  `${baseCode}-${String(n).padStart(2, '0')}`;

/**
 * Locks the base row until the transaction ends, so two admins adding a variant to the same
 * base at the same moment queue up instead of picking the same number.
 */
export async function lockBase(tx: Prisma.TransactionClient, baseId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM item_bases WHERE id = ${baseId}::uuid FOR UPDATE`;
}

/** The highest NN among the base's codes (0 when none). Call after `lockBase`. */
export async function maxVariantNumber(
  tx: Prisma.TransactionClient,
  baseId: string,
  baseCode: string,
): Promise<number> {
  const items = await tx.item.findMany({ where: { baseId }, select: { code: true } });
  const re = new RegExp(`^${baseCode}-(\\d+)$`);
  return items.reduce((max, i) => Math.max(max, Number(re.exec(i.code)?.[1] ?? 0)), 0);
}

/** The code the next variant of a base would get (shown on screen before saving; not reserved). */
export async function previewVariantCode(
  tx: Prisma.TransactionClient,
  baseId: string,
  baseCode: string,
): Promise<string> {
  return formatVariantCode(baseCode, (await maxVariantNumber(tx, baseId, baseCode)) + 1);
}
