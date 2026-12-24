import founder from '../assets/home/founder.webp';
import heroLarge from '../assets/home/hero-l.webp';
import heroSmall from '../assets/home/hero-s.webp';
import lapel from '../assets/home/lapel.webp';
import wideLarge from '../assets/home/wide-l.webp';
import wideSmall from '../assets/home/wide-s.webp';
import type { Lang } from '../lib/lang';

type Text = Record<Lang, string>;
/** `focus` is set on wide photos: where the suit is, from the left, when the frame is narrow. */
export type SuitPhoto = { src: string; focus?: number };

const files = import.meta.glob<string>('../assets/home/suits/*.webp', {
  eager: true,
  import: 'default',
});
const photo = (name: string, focus?: number): SuitPhoto => ({
  src: files[`../assets/home/suits/${name}.webp`]!,
  focus,
});

/**
 * The facts and pictures on the public home page. The wording around them is in the dictionaries
 * (`S.publicHome`). A fact that is left out (WhatsApp, a map) is simply not shown, never guessed.
 */
export const HOME: {
  /** The factory's own photos of its suits. */
  photos: {
    hero: { small: string; large: string };
    lapel: string;
    wide: { small: string; large: string };
  };
  suits: { id: string; name: Text; photos: SuitPhoto[] }[];
  suitSizes: number[];
  founder: { name: Text; photo: string };
  shop: { name: string; facebook: string };
  /** Egyptian numbers as printed on the business card. */
  phones: string[];
  /** The international number, digits only. */
  whatsapp?: string;
  addresses: { label: Text; text: Text; map?: string }[];
} = {
  photos: {
    hero: { small: heroSmall, large: heroLarge },
    lapel,
    wide: { small: wideSmall, large: wideLarge },
  },
  suits: [
    {
      id: 'brown',
      name: { ar: 'بني فاتح', en: 'Light brown' },
      photos: [
        photo('brown-1'),
        photo('brown-2'),
        photo('brown-3', 68),
        photo('brown-4'),
        photo('brown-5', 89),
        photo('brown-6'),
        photo('brown-7', 65),
        photo('brown-8'),
      ],
    },
    {
      id: 'navy',
      name: { ar: 'كحلي', en: 'Navy' },
      photos: [
        photo('navy-1'),
        photo('navy-2'),
        photo('navy-3', 82),
        photo('navy-4'),
        photo('navy-5', 47),
        photo('navy-6'),
      ],
    },
    {
      id: 'grey',
      name: { ar: 'رمادي', en: 'Grey' },
      photos: [photo('grey-1', 91), photo('grey-2', 79)],
    },
    { id: 'light', name: { ar: 'رمادي فاتح', en: 'Light grey' }, photos: [photo('light-1')] },
    {
      id: 'black',
      name: { ar: 'توكسيدو أسود', en: 'Black tuxedo' },
      photos: [photo('black-1'), photo('black-2', 97)],
    },
    {
      id: 'velvet',
      name: { ar: 'توكسيدو بحافة مخملية', en: 'Velvet-trimmed tuxedo' },
      photos: [photo('velvet-1'), photo('velvet-2', 89)],
    },
    {
      id: 'white',
      name: { ar: 'توكسيدو أبيض', en: 'White tuxedo' },
      photos: [photo('white-1'), photo('white-2')],
    },
  ],
  suitSizes: [44, 46, 48, 50, 52, 54, 56, 58, 60, 62],
  // \u200D keeps the ب and the final ي apart; the page's font merges them otherwise.
  founder: { name: { ar: 'أحمد المراكب\u200Dي', en: 'Ahmed Elmarakby' }, photo: founder },
  shop: { name: 'Gotelli', facebook: 'https://www.facebook.com/Gotelli.eg' },
  phones: ['0100 992 3090', '0114 093 8427', '0122 494 4584'],
  whatsapp: '201140938427',
  addresses: [
    {
      label: { ar: 'الوراق', en: 'Warraq' },
      text: {
        ar: '6 شارع فوزي رحيم، من كورنيش النيل، أمام مبنى حي الوراق',
        en: '6 Fawzy Rahim St, off the Nile Corniche, opposite the Warraq district building',
      },
      map: 'https://maps.app.goo.gl/cDe6cEkGNGufU9VQ9',
    },
    {
      label: { ar: 'شبرا الخيمة', en: 'Shubra El Kheima' },
      text: {
        ar: 'عبد المنعم سالم، بيجام، قسم أول',
        en: 'Abdel Moneim Salem, Begam, First District',
      },
      map: 'https://maps.app.goo.gl/wZQJG5LvM24Ehvs38',
    },
  ],
};
