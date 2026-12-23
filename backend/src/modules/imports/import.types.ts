import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';

export type Db = Prisma.TransactionClient | PrismaService;

/** `list` makes the template add a dropdown for the column, filled from the database. */
export interface ImportColumn {
  key: string;
  header: string;
  /** English heading, shown in the template's instructions sheet and in English error messages. */
  headerEn: string;
  required: boolean;
  hint: string;
  list?: 'categories' | 'units' | 'customerTypes' | 'currencies' | 'warehouses';
}

/** The caller's identity and permission checker, for importers whose rows need a per-row permission
 *  check (e.g. ITEM_WAREHOUSE_SETTINGS: items.edit_min / items.edit_location, scoped per warehouse). */
export interface ImportUserCtx {
  userId: string | undefined;
  can(key: string, scope: { warehouseId: string; factoryId: string }): Promise<boolean>;
}

export interface RawRow {
  /** The row number in the Excel sheet (the header is row 1). */
  row: number;
  cells: Record<string, string>;
}

export interface ImportRowError {
  row: number;
  column: string;
  message: string;
  /** English text when the importer has one (the Arabic `message` is always there). */
  messageEn?: string;
}

export interface Importer<P extends { row: number }> {
  columns: ImportColumn[];
  /** Checks every row without writing. Valid rows come back normalised, ready for `commit`.
   *  `userCtx` is only used by importers whose rows need a per-row permission check. */
  validate(rows: RawRow[], db: Db, userCtx?: ImportUserCtx): Promise<{ valid: P[]; errors: ImportRowError[] }>;
  /** Writes inside the caller's transaction. Throws ImportCommitError when a row no longer fits. */
  commit(
    tx: Prisma.TransactionClient,
    rows: P[],
    userId: string | undefined,
    userCtx?: ImportUserCtx,
  ): Promise<Record<string, number>>;
}

/** A row that was valid at validation time but fails at commit (someone changed the data meanwhile). */
export class ImportCommitError extends Error {
  constructor(public readonly detail: ImportRowError) {
    super(detail.message);
  }
}

export const MAX_IMPORT_ROWS = 5000;
