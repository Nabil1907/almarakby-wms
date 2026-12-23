import type { ar } from './ar';

type Widen<T> = T extends string
  ? string
  : T extends (...args: infer A) => infer R
    ? (...args: A) => R
    : T extends readonly [infer X, infer Y]
      ? readonly [Widen<X>, Widen<Y>]
      : { -readonly [K in keyof T]: Widen<T[K]> };

/** The shape every language dictionary must have (string literals widened to string). */
export type Dict = Widen<typeof ar>;
