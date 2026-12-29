import sharp from 'sharp';

/**
 * A picture of a swatch card in ten numbers: its colour, how much the colour changes across it, and how strong its
 * lines are along each direction, fine and coarse. Two pictures of the same cloth give close numbers whatever way
 * the card was held. It only finds cards worth a second look: two plain dark cloths can be as close as one cloth
 * photographed twice.
 */
export type CartelaPrint = number[];

const SIDE = 96;
const COARSE = 4;

/** Two prints closer than this look alike. */
export const LOOKS_ALIKE = 11;

type Plane = { px: number[][]; side: number };

const linear = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

/** CIE Lab, where equal distances look equally different to the eye. */
function lab(r: number, g: number, b: number): number[] {
  const [R, G, B] = [linear(r), linear(g), linear(b)];
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (841 / 108) * t + 4 / 29);
  const x = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047);
  const y = f(0.2126 * R + 0.7152 * G + 0.0722 * B);
  const z = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

function shrink({ px, side }: Plane, by: number): Plane {
  const small = side / by;
  const out: number[][] = [];
  for (let y = 0; y < small; y++)
    for (let x = 0; x < small; x++) {
      const sum = [0, 0, 0];
      for (let j = 0; j < by; j++)
        for (let i = 0; i < by; i++)
          px[(y * by + j) * side + x * by + i].forEach((v, c) => (sum[c] += v));
      out.push(sum.map((v) => v / (by * by)));
    }
  return { px: out, side: small };
}

/** The usual change in lightness from one point to the next, across and down; the stronger first. */
function lines({ px, side }: Plane): [number, number] {
  let across = 0;
  let down = 0;
  for (let y = 0; y < side - 1; y++)
    for (let x = 0; x < side - 1; x++) {
      const here = px[y * side + x][0];
      across += (px[y * side + x + 1][0] - here) ** 2;
      down += (px[(y + 1) * side + x][0] - here) ** 2;
    }
  const n = (side - 1) ** 2;
  const [a, d] = [Math.sqrt(across / n), Math.sqrt(down / n)];
  return a > d ? [a, d] : [d, a];
}

export async function printOf(picture: Buffer): Promise<CartelaPrint> {
  const { width = SIDE, height = SIDE } = await sharp(picture).metadata();
  // The middle of the picture: the edges are the card, the table and the hand holding it.
  const cut = Math.max(1, Math.floor(Math.min(width, height) * 0.6));
  const raw = await sharp(picture)
    .extract({
      left: Math.floor((width - cut) / 2),
      top: Math.floor((height - cut) / 2),
      width: cut,
      height: cut,
    })
    .resize(SIDE, SIDE)
    .toColourspace('srgb')
    .flatten({ background: '#ffffff' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const step = raw.info.channels;
  const at = (i: number, c: number) => raw.data[i * step + (step < 3 ? 0 : c)];
  const px = Array.from({ length: SIDE * SIDE }, (_, i) => lab(at(i, 0), at(i, 1), at(i, 2)));
  const mean = [0, 1, 2].map((c) => px.reduce((s, p) => s + p[c], 0) / px.length);
  const spread = [0, 1, 2].map((c) =>
    Math.sqrt(px.reduce((s, p) => s + (p[c] - mean[c]) ** 2, 0) / px.length),
  );
  const plane = { px, side: SIDE };
  return [...mean, ...spread, ...lines(plane), ...lines(shrink(plane, COARSE))].map(
    (v) => Math.round(v * 100) / 100,
  );
}

/** Lightness counts less than colour: the light of the store changes, the cloth does not. */
const WEIGHTS = [0.45, 1, 1, 0.9, 1, 1, 0.5, 0.5, 0.8, 0.8];

export const distance = (a: CartelaPrint, b: CartelaPrint): number =>
  Math.sqrt(WEIGHTS.reduce((sum, w, i) => sum + (w * (a[i] - b[i])) ** 2, 0));
