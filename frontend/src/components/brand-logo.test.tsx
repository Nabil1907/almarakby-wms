import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BrandLogo } from './brand-logo';

describe('BrandLogo', () => {
  it('renders both the light-bg and dark-bg images for auto mode, pointing at /brand/logo', () => {
    render(<BrandLogo />);
    const imgs = screen.getAllByAltText('ELMARAKBY SUITS') as HTMLImageElement[];
    expect(imgs).toHaveLength(2);
    expect(imgs.some((i) => i.src.includes('variant=dark'))).toBe(true);
    expect(imgs.some((i) => i.src.includes('variant=light'))).toBe(true);
  });

  it('renders only the white shield when pinned to a dark background', () => {
    render(<BrandLogo kind="shield" on="dark-bg" />);
    const imgs = screen.getAllByAltText('ELMARAKBY');
    expect(imgs).toHaveLength(1);
    expect((imgs[0] as HTMLImageElement).src).toContain('variant=light');
    expect((imgs[0] as HTMLImageElement).src).toContain('shield=true');
  });
});
