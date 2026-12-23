-- Sprint 4, Part 0 fixes.

-- 0.8: a new Excel import type, one row per item and warehouse (minimum quantity, locations).
ALTER TYPE "import_type" ADD VALUE 'ITEM_WAREHOUSE_SETTINGS';

-- 0.6: purchase_factor gets 6 decimal places instead of 3 (a factor like 0.9144, yards to metres,
-- was rejected at 3 decimals). Last cheap moment to change it: once an item has movements its
-- factor is locked (UsageService).
ALTER TABLE "item_bases" ALTER COLUMN "purchase_factor" TYPE DECIMAL(18,6);

-- 0.5: audit verification checkpoints, so /audit/verify does not have to walk the whole table
-- every time. One row per completed verification; the latest by verified_at is "the" checkpoint.
CREATE TABLE "audit_checkpoints" (
    "id" UUID NOT NULL,
    "last_id" BIGINT NOT NULL,
    "last_hash" TEXT NOT NULL,
    "verified_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "rows_checked" INTEGER NOT NULL,

    CONSTRAINT "audit_checkpoints_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "audit_checkpoints_verified_at_idx" ON "audit_checkpoints"("verified_at");
