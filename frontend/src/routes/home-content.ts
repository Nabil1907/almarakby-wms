import buttons from '../assets/home/buttons.webp';
import cloth from '../assets/home/cloth.webp';
import cutting from '../assets/home/cutting.webp';
import suitCharcoal from '../assets/home/suit-charcoal.webp';
import suitNavy from '../assets/home/suit-navy.webp';
import suitTan from '../assets/home/suit-tan.webp';
import type { Lang } from '../lib/lang';

type Text = Record<Lang, string>;

/**
 * The facts and pictures on the public home page. The wording around them is in the dictionaries
 * (`S.publicHome`). A fact that is left out (WhatsApp, a map) is simply not shown, never guessed.
 */
export const HOME: {
  /** Drawings, not photos of the factory's own goods: replace them when there are good photos. */
  suits: [string, string, string];
  steps: { cloth: string; cutting: string; delivery: string };
  suitSizes: number[];
  founders: { name: Text; role: Text }[];
  shop: { name: string; facebook: string };
  /** Egyptian numbers as printed on the business card. */
  phones: string[];
  /** The international number, digits only. */
  whatsapp?: string;
  addresses: { label: Text; text: Text; map?: string }[];
} = {
  suits: [suitCharcoal, suitNavy, suitTan],
  steps: { cloth, cutting, delivery: buttons },
  suitSizes: [44, 46, 48, 50, 52, 54, 56, 58, 60, 62],
  founders: [
    {
      name: { ar: 'أحمد المراكبي', en: 'Ahmed Elmarakby' },
      role: { ar: 'شريك مؤسس', en: 'Co-founder' },
    },
    {
      name: { ar: 'محمد المراكبي', en: 'Mohamed Elmarakby' },
      role: { ar: 'شريك مؤسس', en: 'Co-founder' },
    },
  ],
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
