import type { ReactNode } from 'react';

/** Wraps codes, phone numbers and signed quantities so they never come out reversed inside Arabic text. */
export function Ltr({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <bdi dir="ltr" className={className}>
      {children}
    </bdi>
  );
}

/** A document number such as `F1-R-26/4`, always left-to-right. */
export function DocNo({ no, className }: { no: string; className?: string }) {
  return (
    <bdi dir="ltr" className={className} data-docno>
      {no}
    </bdi>
  );
}
