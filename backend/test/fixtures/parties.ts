import type { PrismaClient } from '@prisma/client';
import { buildSearchText } from '../../src/common/arabic-search';

/** Made-up parties: eleven customers with fabric codes 01 to 11, suppliers, workshops and one outside maker. */
export async function seedParties(prisma: PrismaClient): Promise<void> {
  const names = (nameAr: string, nameEn: string, code = '') => ({
    nameAr,
    nameEn,
    searchText: buildSearchText(nameAr, nameEn, code),
  });
  for (let n = 1; n <= 11; n++) {
    const code = String(n).padStart(2, '0');
    await prisma.customer.create({
      data: {
        ...names(`عميل تجريبي ${code}`, `Sample customer ${code}`, code),
        code,
        type: 'WHOLESALE',
      },
    });
  }
  await prisma.supplier.createMany({
    data: [
      { ...names('مورد صوف تركي', 'Turkish wool supplier'), country: 'تركيا', currencyCode: 'USD' },
      {
        ...names('مورد نسيج صيني', 'Chinese textile supplier'),
        country: 'الصين',
        currencyCode: 'CNY',
      },
      { ...names('مورد خيوط محلي', 'Local thread supplier'), country: 'مصر', currencyCode: 'EGP' },
    ],
  });
  await prisma.workshop.createMany({
    data: [
      { ...names('ورشة تطريز', 'Embroidery workshop'), jobType: 'تطريز' },
      { ...names('ورشة كي', 'Pressing workshop'), jobType: 'كي' },
      { ...names('مصنع خارجي', 'Outside maker'), kind: 'OUTSIDE_MAKER' },
    ],
  });
}
