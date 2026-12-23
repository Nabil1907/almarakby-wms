import type { PrismaClient } from '@prisma/client';
import { PERMISSIONS } from '../../src/common/permissions';

/** Syncs the permission catalog from src/common/permissions.ts. Upsert only, never deletes. */
export async function seedPermissions(prisma: PrismaClient): Promise<void> {
  for (const [key, def] of Object.entries(PERMISSIONS) as [
    string,
    { module: string; nameAr: string; nameEn: string },
  ][]) {
    await prisma.permission.upsert({
      where: { key },
      update: { module: def.module, nameAr: def.nameAr, nameEn: def.nameEn },
      create: { key, module: def.module, nameAr: def.nameAr, nameEn: def.nameEn },
    });
  }
}
