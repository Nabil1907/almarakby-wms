import type { PrismaClient } from '@prisma/client';
import { seedCatalog } from './catalog';
import { seedFinishedCatalogItems } from './finished-catalog';
import { seedParties } from './parties';
import { seedStructure } from './structure';
import { seedUsers } from './users';

/** What the e2e tests expect to find, on top of the bootstrap. Never the demo seed, and no real business data. */
export async function seedFixtures(prisma: PrismaClient): Promise<void> {
  await seedStructure(prisma);
  await seedCatalog(prisma);
  await seedFinishedCatalogItems(prisma);
  await seedParties(prisma);
  await seedUsers(prisma);
}
