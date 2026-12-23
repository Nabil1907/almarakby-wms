import {
  IconCircleDot,
  IconHanger,
  IconLayoutGrid,
  IconLink,
  IconPackage,
  IconNeedleThread,
} from '@tabler/icons-react';
import type { CSSProperties, ReactNode } from 'react';
import { Ltr } from './doc-no';

export type ItemKind =
  'fabric' | 'lining' | 'button' | 'thread' | 'zipper' | 'padding' | 'packing' | 'finished';

const ICONS: Record<Exclude<ItemKind, 'fabric' | 'lining'>, typeof IconPackage> = {
  button: IconCircleDot,
  thread: IconNeedleThread,
  zipper: IconLink,
  padding: IconLayoutGrid,
  packing: IconPackage,
  finished: IconHanger,
};

/** A rounded square in the item's colour: diagonal texture for fabrics and linings, an icon for the rest. */
export function Swatch({
  hex,
  kind = 'fabric',
  big,
}: {
  hex: string;
  kind?: ItemKind;
  big?: boolean;
}) {
  const textured = kind === 'fabric' || kind === 'lining';
  const Icon = textured ? null : ICONS[kind];
  return (
    <span
      className={`ds-sw${textured ? ' tex' : ''}${big ? ' big' : ''}`}
      style={{ '--c': hex } as CSSProperties}
      aria-hidden
    >
      {Icon && (
        <i>
          <Icon size={big ? 20 : 13} />
        </i>
      )}
    </span>
  );
}

/** Swatch, the name, and the code and the fabric's owner muted under it. */
export function ItemCell({
  name,
  code,
  owner,
  hex,
  kind,
}: {
  name: ReactNode;
  code?: string;
  /** `ownerLabel(item)`: whose fabric it is. */
  owner?: string;
  hex: string;
  kind?: ItemKind;
}) {
  return (
    <span className="ds-cell">
      <Swatch hex={hex} kind={kind} />
      <span>
        {name}
        {(code || owner) && (
          <>
            <br />
            <small>
              {code && <Ltr>{code}</Ltr>}
              {code && owner && ' · '}
              {owner}
            </small>
          </>
        )}
      </span>
    </span>
  );
}
