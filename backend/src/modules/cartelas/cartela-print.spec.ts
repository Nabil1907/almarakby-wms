import sharp from 'sharp';
import { distance, LOOKS_ALIKE, printOf } from './cartela-print';

/** A cloth drawn as SVG, "photographed" with another light, crop, turn and JPEG quality. */
type Cloth = { ground: string; line?: string; gap?: number; width?: number; check?: boolean };
const svg = ({ ground, line, gap = 24, width = 3, check }: Cloth) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="900"><defs>
    <pattern id="p" width="${gap}" height="${gap}" patternUnits="userSpaceOnUse">
      <rect width="${gap}" height="${gap}" fill="${ground}"/>
      ${line ? `<rect width="${width}" height="${gap}" fill="${line}"/>` : ''}
      ${line && check ? `<rect width="${gap}" height="${width}" fill="${line}"/>` : ''}
    </pattern></defs><rect width="900" height="900" fill="url(#p)"/></svg>`);
const photo = async (
  cloth: Cloth,
  { light = 1, turn = 0, cut = 900 }: { light?: number; turn?: number; cut?: number } = {},
) => {
  const flat = await sharp(svg(cloth))
    .extract({ left: 0, top: 0, width: cut, height: cut })
    .png()
    .toBuffer();
  return printOf(
    await sharp(flat).rotate(turn).modulate({ brightness: light }).jpeg({ quality: 70 }).toBuffer(),
  );
};

const navyStripe: Cloth = { ground: '#1d2a4d', line: '#c9d2e6' };
const beige: Cloth = { ground: '#c8b08a' };
const greyCheck: Cloth = { ground: '#8b8f94', line: '#33363b', check: true };

describe('the print of a swatch card', () => {
  it.each([
    ['striped', navyStripe],
    ['plain', beige],
    ['checked', greyCheck],
  ])(
    'a %s cloth is found again in another light, turned round and cut differently',
    async (_n, cloth) => {
      const kept = await photo(cloth);
      for (const again of [
        { light: 1.15 },
        { light: 0.88 },
        { turn: 90 },
        { cut: 820, light: 1.08 },
      ])
        expect(distance(kept, await photo(cloth, again))).toBeLessThan(LOOKS_ALIKE);
    },
  );

  it('other colours, and the same colour with another pattern, are not suggested', async () => {
    const kept = await photo(navyStripe);
    for (const other of [
      beige,
      greyCheck,
      { ground: '#1d2a4d' },
      { ground: '#5a1f2a', line: '#c9d2e6' },
      { ground: '#1d2a4d', line: '#c9d2e6', check: true, width: 8 },
    ])
      expect(distance(kept, await photo(other))).toBeGreaterThan(LOOKS_ALIKE);
  });

  it('a black and white picture has a print too', async () => {
    const grey = await sharp({
      create: { width: 300, height: 200, channels: 3, background: '#777777' },
    })
      .greyscale()
      .png()
      .toBuffer();
    expect((await printOf(grey)).every(Number.isFinite)).toBe(true);
  });
});
