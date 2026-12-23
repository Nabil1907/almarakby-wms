import { getLang } from '../lib/lang';

/**
 * English names for the prototype's sample data (the mock pages only). The real data carries both
 * names itself. 'أ. كريم يوسف' has no English name on purpose: it shows the fallback in English mode.
 */
const EN: Record<string, string> = {
  'المصنع الأول': 'Factory 1',
  'المصنع الثاني': 'Factory 2',
  'مخزن الأقمشة': 'Fabric Store',
  'مخزن الإكسسوار والخامات': 'Accessories Store',
  'مخزن تحت التشغيل': 'Work in Progress',
  'مخزن المنتج التام': 'Finished Goods',
  'مخزن خامات العملاء': 'Customer Materials',
  'معرض البيع': 'Showroom',
  أقمشة: 'Fabrics',
  بطانات: 'Linings',
  زراير: 'Buttons',
  خيوط: 'Threads',
  سوست: 'Zippers',
  'حشو وفازلين': 'Padding and interfacing',
  تغليف: 'Packing',
  'منتج تام': 'Finished goods',
  'صوف تركي': 'Turkish Wool',
  'صوف تركي مقلم': 'Turkish Striped Wool',
  'تويد تركي': 'Turkish Tweed',
  'كشمير تركي': 'Turkish Cashmere',
  'بوليستر فيسكوز صيني': 'Chinese Polyester Viscose',
  'كتان صيني': 'Chinese Linen',
  'قماش سهرة صيني': 'Chinese Evening Fabric',
  'بطانة ساتان صيني': 'Chinese Satin Lining',
  'بطانة تركي منقوشة': 'Turkish Patterned Lining',
  'زرار جاكيت قرن': 'Horn Jacket Button',
  'زرار جاكيت معدن': 'Metal Jacket Button',
  'زرار بنطلون': 'Trouser Button',
  'خيط بوليستر': 'Polyester Thread',
  'سوستة بنطلون 18 سم': 'Trouser Zipper 18 cm',
  'فازلين لاصق': 'Fusible Interfacing',
  'كتافات جاهزة': 'Shoulder Pads',
  'شماعة خشب': 'Wooden Hanger',
  'كيس بدلة': 'Suit Bag',
  'بدلة كلاسيك': 'Classic Suit',
  'بدلة سليم': 'Slim Suit',
  'جاكيت كاروه منفصل': 'Separate Checked Jacket',
  'قميص قطن أبيض': 'White Cotton Shirt',
  أبيض: 'White',
  'أزرق سماوي': 'Sky Blue',
  أسود: 'Black',
  'أسود لامع': 'Glossy Black',
  'أسود لين 24': 'Black Ligne 24',
  'أسود لين 32': 'Black Ligne 32',
  'أسود مقاس 48': 'Black Size 48',
  بني: 'Brown',
  'بني لين 24': 'Brown Ligne 24',
  'بني لين 32': 'Brown Ligne 32',
  بيج: 'Beige',
  جملي: 'Camel',
  'دهبي لين 32': 'Gold Ligne 32',
  رمادي: 'Grey',
  'رمادي فاتح': 'Light Grey',
  'رمادي فحمي': 'Charcoal Grey',
  'رمادي مقاس 50': 'Grey Size 50',
  'رمادي مقلم': 'Striped Grey',
  زيتي: 'Olive',
  شفاف: 'Clear',
  طبيعي: 'Natural',
  'كاروه بني': 'Brown Check',
  'كاروه مقاس 50': 'Check Size 50',
  كحلي: 'Navy',
  'كحلي مقاس 50': 'Navy Size 50',
  'كحلي مقاس 52': 'Navy Size 52',
  'كحلي مقلم': 'Striped Navy',
  'مقاس L': 'Size L',
  'مقاس قياسي': 'Standard Size',
  نبيتي: 'Burgundy',
  'محل النور للأقمشة، الموسكي': 'El Nour Fabrics, Mouski',
  'شركة الأناقة للملابس، الإسكندرية': 'Elegance Clothing Co., Alexandria',
  'الحاج سعيد عبد الله، تاجر جملة': 'Hajj Saeed Abdallah, wholesaler',
  'محل الصفا': 'El Safa Shop',
  'بورصة تكستيل (تركيا)': 'Bursa Textile (Turkey)',
  'قوانغجو للأقمشة (الصين)': 'Guangzhou Fabrics (China)',
  'شاوشينغ للنسيج (الصين)': 'Shaoxing Textile (China)',
  'مصنع الأمل للزراير': 'El Amal Button Factory',
  'ورشة النصر للتطريز': 'El Nasr Embroidery Workshop',
  'مكوى الأمانة': 'El Amana Pressing',
  تطريز: 'Embroidery',
  كي: 'Pressing',
  دولار: 'US Dollar',
  يوان: 'Yuan',
  'ليرة تركي': 'Turkish Lira',
  جنيه: 'Egyptian Pound',
  إكسسوار: 'Accessories',
  'تحت التشغيل': 'Work in progress',
  'خامات عملاء': 'Customer materials',
};

/** The sample string in the UI language (the Arabic one when it has no English name). */
export const L = (ar: string): string => (getLang() === 'en' ? (EN[ar] ?? ar) : ar);
export const ENof = (ar: string): string => EN[ar] ?? ar;

const ORIG = new WeakMap<object, Record<string, string>>();
/** The Arabic original of a localized property (paper prints both languages whatever the UI shows). */
export const orig = (obj: object, key: string): string => ORIG.get(obj)?.[key] ?? String((obj as Record<string, unknown>)[key]);

/** Makes `obj[key]` follow the UI language, so pages keep reading `.name`. */
export function localizeProp<T extends object>(obj: T, key: keyof T): void {
  const ar = obj[key] as unknown as string;
  ORIG.set(obj, { ...(ORIG.get(obj) ?? {}), [String(key)]: ar });
  Object.defineProperty(obj, key, { get: () => L(ar), enumerable: true, configurable: true });
}
