/**
 * Enums exposed to the frontend through GET /meta/enums.
 * The values mirror the Prisma enums (checked by enums.spec.ts) and are kept here as plain
 * const objects so business code and the meta endpoint share one definition.
 */

const e = <T extends readonly string[]>(...v: T) =>
  Object.fromEntries(v.map((x) => [x, x])) as { [K in T[number]]: K };

export const ScopeType = e('ALL', 'FACTORY', 'WAREHOUSE');
export const OverrideEffect = e('ALLOW', 'DENY');
export const AuditResult = e('SUCCESS', 'DENIED', 'FAILED');
export const WarehouseKind = e(
  'FABRIC',
  'ACCESSORY',
  'WIP',
  'FINISHED',
  'SHOWROOM',
  'CUSTOMER_MATERIAL',
);
export const TrackingMode = e('ROLL', 'QUANTITY');
export const CustomerType = e('WHOLESALE', 'RETAIL', 'CORPORATE', 'BRANCH');
export const RollStatus = e('AVAILABLE', 'IN_TRANSIT', 'SOLD', 'CONSUMED', 'LOST', 'EMPTY');
export const MovementType = e(
  'RECEIPT',
  'SALE',
  'TRANSFER_OUT',
  'TRANSFER_IN',
  'COUNT_ADJUSTMENT',
  'ISSUE_TO_WIP',
  'RETURN_IN',
  'RETURN_OUT',
  'SCRAP',
  'REVERSAL',
  'OPENING_BALANCE',
  'RECLASSIFY_OUT',
  'RECLASSIFY_IN',
);
export const DocumentType = e(
  'RECEIPT',
  'TRANSFER',
  'COUNT',
  'OUTWORK',
  'CUSTOMER_RETURN',
  'SUPPLIER_RETURN',
  'SCRAP',
  'REVERSAL',
  'OPENING_BALANCE',
  'FINISHED_RECEIPT',
  'FINISHED_ISSUE',
  'RECLASSIFICATION',
  'FABRIC_ISSUE',
  'CUTTING_RETURN',
);
export const FabricIssueKind = e('TO_CUTTING', 'SOLD', 'OUTSIDE_MAKER', 'BACK_TO_CUSTOMER');
export const ApprovalDecision = e('PENDING', 'APPROVED', 'REJECTED');
export const ProductionPart = e('JACKET', 'TROUSERS');
export const WorkstationKind = e('MACHINE', 'TABLE', 'IRON');
export const LandedCostMethod = e('BY_QTY', 'BY_VALUE', 'MANUAL');
export const NotificationChannel = e('IN_APP', 'WHATSAPP');

/** Enums that have a matching Prisma enum (same name, same values). */
export const PRISMA_ENUMS = {
  ScopeType,
  OverrideEffect,
  AuditResult,
  WarehouseKind,
  TrackingMode,
  CustomerType,
  RollStatus,
  MovementType,
  DocumentType,
  ApprovalDecision,
  LandedCostMethod,
  NotificationChannel,
  FabricIssueKind,
  ProductionPart,
  WorkstationKind,
} as const;

export type EnumName = keyof typeof PRISMA_ENUMS;

/** Letter used in the display number `{factoryCode}-{typeLetter}-{yy}/{number}`. */
export const DOCUMENT_TYPE_LETTER = {
  RECEIPT: 'R',
  TRANSFER: 'T',
  COUNT: 'C',
  OUTWORK: 'W',
  CUSTOMER_RETURN: 'CR',
  SUPPLIER_RETURN: 'SR',
  SCRAP: 'X',
  REVERSAL: 'V',
  OPENING_BALANCE: 'O',
  FINISHED_RECEIPT: 'P',
  FINISHED_ISSUE: 'D',
  RECLASSIFICATION: 'K',
  /// Sprint 6, section 3. The spec doesn't give a letter; CR and SR are taken (customer/supplier
  /// returns), so fabric issues use FI. See README#Assumptions.
  FABRIC_ISSUE: 'FI',
  /// Sprint 6, section 4. The spec says "letter CR", already used by CUSTOMER_RETURN — CB used
  /// instead (Cutting Back). See README#Assumptions.
  CUTTING_RETURN: 'CB',
} as const satisfies Record<keyof typeof DocumentType, string>;

/** Company-wide (not per-factory) counters: customer orders and invoices. Sprint 5. */
export const GLOBAL_SEQUENCE_LETTER = { ORDER: 'O', INVOICE: 'I' } as const;
export type GlobalSequenceKind = keyof typeof GLOBAL_SEQUENCE_LETTER;

/** Allowed `Document.status` values per document type (status is a free String in the DB). */
export const DOCUMENT_STATUSES = {
  RECEIPT: [
    'DRAFT',
    'PENDING_CONFIRM',
    'RETURNED',
    'POSTED',
    'SHORTAGE_PENDING',
    'CLOSED',
    'REVERSED',
  ],
  TRANSFER: [
    'DRAFT',
    'PENDING_APPROVAL',
    'APPROVED',
    'SENT',
    'RECEIVED',
    'RECEIVED_WITH_DIFF',
    'REJECTED',
    'CANCELLED',
  ],
  COUNT: ['DRAFT', 'PENDING_APPROVAL', 'POSTED', 'REJECTED', 'CANCELLED'],
  OUTWORK: ['DRAFT', 'DISPATCHED', 'PARTIALLY_RETURNED', 'RETURNED', 'CANCELLED'],
  CUSTOMER_RETURN: ['PENDING_APPROVAL', 'POSTED', 'REJECTED'],
  SUPPLIER_RETURN: ['DRAFT', 'PENDING_APPROVAL', 'POSTED', 'CANCELLED'],
  SCRAP: ['PENDING_APPROVAL', 'POSTED', 'REJECTED'],
  REVERSAL: ['POSTED'],
  OPENING_BALANCE: ['DRAFT', 'POSTED'],
  FINISHED_RECEIPT: ['DRAFT', 'POSTED', 'REVERSED'],
  FINISHED_ISSUE: ['POSTED', 'REVERSED'],
  RECLASSIFICATION: ['PENDING_APPROVAL', 'POSTED', 'REJECTED'],
  FABRIC_ISSUE: ['DRAFT', 'PENDING_APPROVAL', 'POSTED', 'REJECTED', 'REVERSED'],
  CUTTING_RETURN: ['POSTED', 'REVERSED'],
} as const satisfies Record<keyof typeof DocumentType, readonly string[]>;

export type DocumentStatus = (typeof DOCUMENT_STATUSES)[keyof typeof DOCUMENT_STATUSES][number];

/**
 * Which warehouse kinds may hold which class of item. The class comes from the item's category
 * (see `categoryClass`). Fabrics and linings are rolls; buttons, thread, zippers, padding and packing
 * are accessories; finished goods are their own class.
 */
export type ItemClass = 'FABRIC' | 'ACCESSORY' | 'FINISHED';

export const CATEGORY_CLASS: Record<string, ItemClass> = {
  FABRIC: 'FABRIC',
  LINING: 'FABRIC',
  BUTTON: 'ACCESSORY',
  THREAD: 'ACCESSORY',
  ZIPPER: 'ACCESSORY',
  PADDING: 'ACCESSORY',
  PACKING: 'ACCESSORY',
  FINISHED: 'FINISHED',
};

/** A category an admin created later: rolls behave like fabric, quantities like accessories. */
export function categoryClass(code: string, trackingMode: 'ROLL' | 'QUANTITY'): ItemClass {
  return CATEGORY_CLASS[code] ?? (trackingMode === 'ROLL' ? 'FABRIC' : 'ACCESSORY');
}

export const WAREHOUSE_KINDS_FOR_CLASS: Record<ItemClass, readonly (keyof typeof WarehouseKind)[]> =
  {
    FABRIC: ['FABRIC', 'WIP', 'CUSTOMER_MATERIAL'],
    ACCESSORY: ['ACCESSORY', 'WIP', 'CUSTOMER_MATERIAL'],
    FINISHED: ['FINISHED', 'SHOWROOM', 'WIP'],
  };
