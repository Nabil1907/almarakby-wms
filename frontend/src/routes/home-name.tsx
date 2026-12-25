import { Fragment } from 'react';

const NAME = 'المراكبي';

/**
 * Text that holds the family name in Arabic. The page's font merges the last two letters of the
 * name, so the name alone is set in a cut of the same font that has no merged shapes.
 */
export function WithName({ children }: { children: string }) {
  return children.split(NAME).map((part, i) => (
    <Fragment key={i}>
      {i > 0 && <span className="home-name">{NAME}</span>}
      {part}
    </Fragment>
  ));
}
