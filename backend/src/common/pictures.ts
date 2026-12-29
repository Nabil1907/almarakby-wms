import sharp, { type ResizeOptions } from 'sharp';
import { badRequest } from './errors';

/** A small file can still unpack into a huge picture. */
const MAX_PIXELS = 50_000_000;

/** By the first bytes: the name and the type the browser sends prove nothing. */
function isPicture(b: Buffer): boolean {
  const jpeg = b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
  const png = b
    .subarray(0, 8)
    .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const webp = b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP';
  return jpeg || png || webp;
}

/** A new WebP made from an uploaded picture, which carries none of its hidden data (place, camera). */
export async function cleanPicture(file: Buffer, size: ResizeOptions): Promise<Buffer> {
  const refused = () =>
    badRequest(
      'INVALID_FILE_TYPE',
      'الصورة لازم تكون JPG أو PNG أو WebP سليمة',
      undefined,
      'The picture must be a valid JPG, PNG or WebP',
    );
  if (!isPicture(file)) throw refused();
  try {
    return await sharp(file, { limitInputPixels: MAX_PIXELS })
      .rotate() // as the phone held it: that note goes away with the rest of the hidden data
      .resize(size)
      .webp({ quality: 82 })
      .toBuffer();
  } catch {
    throw refused();
  }
}
