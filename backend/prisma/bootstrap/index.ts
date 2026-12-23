import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { ADMIN_USERNAME } from './admin';
import { bootstrap } from './bootstrap';

/** `pnpm db:seed` */
async function main(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    const admin = await bootstrap(prisma, process.env.ADMIN_INITIAL_PASSWORD);
    console.log('✔ system data is in place');
    if (!admin.created) {
      console.log(`✔ user "${ADMIN_USERNAME}" already exists, left as it is`);
    } else if (admin.generatedPassword) {
      console.log(
        `✔ created user "${ADMIN_USERNAME}" with a random password, shown only this once:`,
      );
      console.log(`\n    ${admin.generatedPassword}\n`);
    } else {
      console.log(
        `✔ created user "${ADMIN_USERNAME}" with ADMIN_INITIAL_PASSWORD from backend/.env`,
      );
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
