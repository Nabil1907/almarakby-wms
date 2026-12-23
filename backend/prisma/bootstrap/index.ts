import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { bootstrap } from './bootstrap';
import { reportFirstUsers } from './first-passwords';

/** `pnpm db:seed` */
async function main(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    const users = await bootstrap(prisma, { adminPassword: process.env.ADMIN_INITIAL_PASSWORD });
    console.log('✔ system data is in place');
    reportFirstUsers(users);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
