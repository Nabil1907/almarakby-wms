import type { PrismaClient, TrackingMode } from '@prisma/client';
import { buildSearchText } from '../../src/common/arabic-search';

/** Lists the code or the factory's paper forms rely on. Renamed or added to on screen, never business data. */

const CATEGORIES: { code: string; nameAr: string; nameEn: string; trackingMode: TrackingMode }[] = [
  { code: 'FABRIC', nameAr: 'أقمشة', nameEn: 'Fabrics', trackingMode: 'ROLL' },
  { code: 'LINING', nameAr: 'بطانات', nameEn: 'Linings', trackingMode: 'ROLL' },
  { code: 'BUTTON', nameAr: 'زراير', nameEn: 'Buttons', trackingMode: 'QUANTITY' },
  { code: 'THREAD', nameAr: 'خيوط', nameEn: 'Threads', trackingMode: 'QUANTITY' },
  { code: 'ZIPPER', nameAr: 'سوست', nameEn: 'Zippers', trackingMode: 'QUANTITY' },
  {
    code: 'PADDING',
    nameAr: 'حشو وفازلين',
    nameEn: 'Padding and Interlining',
    trackingMode: 'QUANTITY',
  },
  { code: 'PACKING', nameAr: 'تغليف', nameEn: 'Packing', trackingMode: 'QUANTITY' },
  { code: 'FINISHED', nameAr: 'منتج تام', nameEn: 'Finished Goods', trackingMode: 'QUANTITY' },
];

const UNITS = [
  { code: 'M', nameAr: 'متر', nameEn: 'Meter' },
  { code: 'YD', nameAr: 'ياردة', nameEn: 'Yard' },
  { code: 'PC', nameAr: 'قطعة', nameEn: 'Piece' },
  { code: 'KG', nameAr: 'كيلو', nameEn: 'Kilogram' },
  { code: 'SPOOL', nameAr: 'بكرة', nameEn: 'Spool' },
  { code: 'PAIR', nameAr: 'زوج', nameEn: 'Pair' },
  { code: 'GROSS', nameAr: 'جروس', nameEn: 'Gross' },
  { code: 'CTN', nameAr: 'كرتونة', nameEn: 'Carton' },
  { code: 'BUNDLE', nameAr: 'ربطة', nameEn: 'Bundle' },
  { code: 'TOP', nameAr: 'توب', nameEn: 'Bolt' },
];

/** The factory's color codes, 001 to 024 (part of every fabric code). */
const COLORS = [
  { code: '001', nameAr: 'أبيض', nameEn: 'White' },
  { code: '002', nameAr: 'أسود', nameEn: 'Black' },
  { code: '003', nameAr: 'أوف وايت', nameEn: 'Off White' },
  { code: '004', nameAr: 'بيج', nameEn: 'Beige' },
  { code: '005', nameAr: 'كافية', nameEn: 'Coffee' },
  { code: '006', nameAr: 'جملي', nameEn: 'Camel' },
  { code: '007', nameAr: 'بني', nameEn: 'Brown' },
  { code: '008', nameAr: 'رمادي فاتح', nameEn: 'Light Grey' },
  { code: '009', nameAr: 'رمادي غامق', nameEn: 'Dark Grey' },
  { code: '010', nameAr: 'ازرق سماوي', nameEn: 'Sky Blue' },
  { code: '011', nameAr: 'ازرق بترولي', nameEn: 'Petrol Blue' },
  { code: '012', nameAr: 'كحلي', nameEn: 'Navy' },
  { code: '013', nameAr: 'زيتي فاتح', nameEn: 'Light Olive' },
  { code: '014', nameAr: 'زيتي غامق', nameEn: 'Dark Olive' },
  { code: '015', nameAr: 'أصفر', nameEn: 'Yellow' },
  { code: '016', nameAr: 'نبيتي فاتح', nameEn: 'Light Burgundy' },
  { code: '017', nameAr: 'نبيتي غامق', nameEn: 'Dark Burgundy' },
  { code: '018', nameAr: 'بينك', nameEn: 'Pink' },
  { code: '019', nameAr: 'موف', nameEn: 'Mauve' },
  { code: '020', nameAr: 'زهري', nameEn: 'Rose' },
  { code: '021', nameAr: 'رمادي وسط', nameEn: 'Medium Grey' },
  { code: '022', nameAr: 'رمادى غامق 2', nameEn: 'Dark Grey 2' },
  { code: '023', nameAr: 'ذهبى', nameEn: 'Gold' },
  { code: '024', nameAr: 'فضى', nameEn: 'Silver' },
];

/** Starting rates only: the admin sets the real ones on the currencies screen. */
const CURRENCIES = [
  { code: 'USD', nameAr: 'دولار أمريكي', nameEn: 'US Dollar', defaultRate: '50.2' },
  { code: 'CNY', nameAr: 'يوان صيني', nameEn: 'Chinese Yuan', defaultRate: '7.0' },
  { code: 'TRY', nameAr: 'ليرة تركية', nameEn: 'Turkish Lira', defaultRate: '1.45' },
  { code: 'EGP', nameAr: 'جنيه مصري', nameEn: 'Egyptian Pound', defaultRate: '1' },
];

/** Owner of customer fabric whose customer is not known yet. One row, found by its flag, hidden from customer lists. */
const UNKNOWN_OWNER = {
  nameAr: 'غير معروف (قماش عملاء غير مصنف)',
  nameEn: 'Unknown (unclassified customer material)',
};

/** Rows are only created. What an admin changed on screen survives another run. */
export async function seedReference(prisma: PrismaClient): Promise<void> {
  for (const c of CATEGORIES)
    await prisma.category.upsert({ where: { code: c.code }, update: {}, create: c });
  for (const u of UNITS)
    await prisma.unit.upsert({ where: { code: u.code }, update: {}, create: u });
  for (const c of COLORS)
    await prisma.color.upsert({ where: { code: c.code }, update: {}, create: c });

  for (const c of CURRENCIES) {
    const row = await prisma.currency.upsert({ where: { code: c.code }, update: {}, create: c });
    // Every currency starts its history with the rate it was created with.
    if ((await prisma.currencyRateHistory.count({ where: { currencyCode: c.code } })) === 0)
      await prisma.currencyRateHistory.create({
        data: { currencyCode: c.code, rate: row.defaultRate },
      });
  }

  if (!(await prisma.customer.findFirst({ where: { isSystemUnknownOwner: true } })))
    await prisma.customer.create({
      data: {
        ...UNKNOWN_OWNER,
        type: 'WHOLESALE',
        isSystemUnknownOwner: true,
        searchText: buildSearchText(UNKNOWN_OWNER.nameAr, UNKNOWN_OWNER.nameEn),
      },
    });
}
