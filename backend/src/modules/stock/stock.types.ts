import type { CostLayer, MovementType, Roll, StockMovement, TransitLot } from '@prisma/client';
import type Decimal from 'decimal.js';

/** Anything decimal.js accepts: numbers are fine for tests, strings are what the API sends. */
export type Dec = Decimal.Value;

/** Common to every engine call that writes ledger rows. */
export interface EngineCall {
  documentId: string;
  /** The document line this belongs to (optional). */
  lineId?: string | null;
  /** Who is acting. Defaults to the request's user; jobs and tests must pass it. */
  userId?: string;
}

/** Why stock leaves: decides the roll's final status (SALE → SOLD; ISSUE_TO_WIP/SCRAP/RETURN_OUT → CONSUMED). */
export type ConsumeType = 'SALE' | 'ISSUE_TO_WIP' | 'SCRAP' | 'RETURN_OUT' | 'RECLASSIFY_OUT';

export interface ReceiveRollInput {
  lot?: string | null;
  supplierLength?: Dec | null;
  /** Measured length, in the item's stock unit. */
  actualLength: Dec;
  locationId?: string | null;
  unitCostEgp?: Dec | null;
}
export interface ReceiveRollsInput extends EngineCall {
  warehouseId: string;
  itemId: string;
  ownerCustomerId?: string | null;
  rolls: ReceiveRollInput[];
}

export interface ReceiveQtyInput extends EngineCall {
  warehouseId: string;
  itemId: string;
  ownerCustomerId?: string | null;
  /** In stock units. */
  qty: Dec;
  unitCostEgp?: Dec | null;
}
export interface ReceiveQtyResult {
  movement: StockMovement;
  layer: CostLayer;
}

export interface ConsumeRollInput extends EngineCall {
  rollId: string;
  /** Default: the whole remaining length. */
  length?: Dec;
  type: ConsumeType;
  /** If given, the roll's owner must equal it (null = company stock). */
  expectOwnerCustomerId?: string | null;
}
export interface ConsumeRollResult {
  roll: Roll;
  movement: StockMovement;
}

export interface ConsumeQtyInput extends EngineCall {
  warehouseId: string;
  itemId: string;
  ownerCustomerId?: string | null;
  qty: Dec;
  type: ConsumeType;
}
export interface ConsumeQtyResult {
  /** One per layer touched, each with that layer's cost. */
  movements: StockMovement[];
  /** Sum of qty × cost; null when any layer touched has no cost yet. */
  totalCostEgp: string | null;
}

export interface TransitItemInput {
  itemId: string;
  warehouseId: string;
  ownerCustomerId?: string | null;
  qty: Dec;
}
export interface StartTransitInput {
  documentId: string;
  userId?: string;
  rollIds?: string[];
  items?: TransitItemInput[];
}
export interface StartTransitResult {
  movements: StockMovement[];
  lots: TransitLot[];
}

export interface EndTransitInput {
  documentId: string;
  toWarehouseId: string;
  userId?: string;
  received: {
    /** `receivedLength` defaults to what was sent; it cannot be more. A roll not listed is "missing". */
    rolls?: { rollId: string; receivedLength?: Dec; locationId?: string | null }[];
    items?: { itemId: string; ownerCustomerId?: string | null; qty: Dec }[];
  };
}
export interface TransitDifference {
  itemId: string;
  rollId?: string;
  ownerCustomerId: string | null;
  sent: string;
  received: string;
  difference: string;
}
export interface EndTransitResult {
  movements: StockMovement[];
  arrivedRolls: Roll[];
  /** Rolls sent on this document that have not arrived: they stay IN_TRANSIT. */
  missingRolls: { rollId: string; code: string; itemId: string; length: string }[];
  /** Everything where received differs from sent (short rolls, short quantities). What is left over stays in transit. */
  differences: TransitDifference[];
}

export interface WriteOffTransitInput {
  documentId: string;
  /** The warehouse the transfer left from. */
  fromWarehouseId: string;
  userId?: string;
  /** Rolls that never arrived, or arrived short. */
  rollIds?: string[];
  /** Quantity items with something left on the road. */
  itemIds?: string[];
}
export interface WriteOffTransitResult {
  movements: StockMovement[];
  lost: { itemId: string; rollId?: string; qty: string }[];
}

export interface AdjustInput {
  documentId: string;
  lineId?: string | null;
  userId?: string;
  warehouseId: string;
  /** Quantity items: set the balance to the counted quantity. */
  items?: { itemId: string; ownerCustomerId?: string | null; countedQty: Dec }[];
  /** Rolls: set the remaining length to the counted length. */
  rolls?: { rollId: string; countedLength: Dec }[];
  /** Rolls that were not found. AVAILABLE ones are written off with a movement; IN_TRANSIT ones just become LOST. */
  lostRollIds?: string[];
}
export interface AdjustDifference {
  kind: 'ROLL' | 'ITEM' | 'LOST';
  itemId: string;
  rollId?: string;
  ownerCustomerId: string | null;
  before: string;
  after: string;
  difference: string;
}
export interface AdjustResult {
  movements: StockMovement[];
  differences: AdjustDifference[];
}

export interface ReverseInput {
  originalDocumentId: string;
  reversalDocumentId: string;
  userId?: string;
}
export interface ReverseResult {
  movements: StockMovement[];
}

export interface SetCostInput {
  receiptDocumentId: string;
  userId?: string;
  costs: { itemId: string; unitCostEgp: Dec | null }[];
}
export interface SetCostResult {
  rollsUpdated: number;
  layersUpdated: number;
}

export interface MarkRemnantInput {
  rollId: string;
  on: boolean;
  userId?: string;
}

export interface BalanceKey {
  itemId: string;
  warehouseId: string;
  ownerCustomerId: string | null;
}

export type { MovementType };
