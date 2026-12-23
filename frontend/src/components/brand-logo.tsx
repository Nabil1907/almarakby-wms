import { useBrand } from '../lib/brand';

type Kind = 'full' | 'shield';
/** 'auto' follows the page's own light/dark theme (login, loading, error pages); 'light-bg' /
 *  'dark-bg' pins a side regardless of theme (the navy sidebar always wants the white logo). */
type On = 'auto' | 'light-bg' | 'dark-bg';

/**
 * Shows the right logo for its background: black on light, white on dark. `on="auto"` renders
 * both images and toggles them with CSS (`ds-brand-logo--*`, see styles), so there's no flash
 * while the theme is resolved; a pinned `on` renders only the one image.
 */
export function BrandLogo({ kind = 'full', on = 'auto', height, width, className }: { kind?: Kind; on?: On; height?: number; width?: number; className?: string }) {
  const brand = useBrand();
  const alt = kind === 'full' ? 'ELMARAKBY SUITS' : 'ELMARAKBY';
  const dark = kind === 'full' ? brand.logoDark : brand.shieldDark;
  const light = kind === 'full' ? brand.logoLight : brand.shieldLight;
  if (on === 'light-bg') return <img src={dark} alt={alt} height={height} width={width} className={className} />;
  if (on === 'dark-bg') return <img src={light} alt={alt} height={height} width={width} className={className} />;
  return (
    <>
      <img src={dark} alt={alt} height={height} width={width} className={`ds-brand-logo ds-brand-logo--on-light ${className ?? ''}`} />
      <img src={light} alt={alt} height={height} width={width} className={`ds-brand-logo ds-brand-logo--on-dark ${className ?? ''}`} />
    </>
  );
}
