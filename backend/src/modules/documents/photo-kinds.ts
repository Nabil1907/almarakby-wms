/** Records other than stock documents that carry photos. */
export const PHOTO_KINDS = ['items', 'fabric-order-lines', 'invoices'] as const;
export type PhotoKind = (typeof PHOTO_KINDS)[number];
