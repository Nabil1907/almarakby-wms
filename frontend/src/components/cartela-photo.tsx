import { IconPhoto } from '@tabler/icons-react';
import { S } from '../i18n';
import { useBlobUrl } from '../lib/blob-url';

/** The picture of a swatch card, or an empty frame when it came without one. */
export function CartelaPhoto({
  photoId,
  code,
  size = 56,
}: {
  photoId: string | null;
  code: string;
  size?: number;
}) {
  const src = useBlobUrl(photoId && `/cartela-photos/${photoId}`);
  return (
    <span className="ds-cartela" style={{ width: size, height: size }}>
      {src ? <img src={src} alt={S.cart.photoOf(code)} /> : <IconPhoto size={22} aria-hidden />}
    </span>
  );
}
