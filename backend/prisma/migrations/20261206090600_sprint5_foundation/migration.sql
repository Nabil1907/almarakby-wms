-- CreateEnum (guarded: a prior partial run of this migration may have already created these)
DO $$ BEGIN
  CREATE TYPE "workshop_kind" AS ENUM ('WORKSHOP', 'OUTSIDE_MAKER');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "fabric_origin" AS ENUM ('EGYPTIAN', 'TURKISH', 'CHINESE', 'UNKNOWN');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AlterEnum (guarded)
DO $$ BEGIN
  ALTER TYPE "customer_type" ADD VALUE 'BRANCH';
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Sprint 5, section 0: remove the old sale-request approval rule and any gate-pass doc-type rows
-- before the enum is narrowed (GATE_PASS was already gone from a prior sprint; SALE is removed here).
DELETE FROM "approval_rules" WHERE "doc_type" = 'SALE';
DELETE FROM "doc_sequences" WHERE "doc_type" = 'SALE';
DELETE FROM "documents" WHERE "type" = 'SALE';

-- AlterEnum
BEGIN;
CREATE TYPE "document_type_new" AS ENUM ('RECEIPT', 'TRANSFER', 'COUNT', 'OUTWORK', 'CUSTOMER_RETURN', 'SUPPLIER_RETURN', 'SCRAP', 'REVERSAL', 'OPENING_BALANCE', 'FINISHED_RECEIPT', 'FINISHED_ISSUE', 'RECLASSIFICATION');
ALTER TABLE "documents" ALTER COLUMN "type" TYPE "document_type_new" USING ("type"::text::"document_type_new");
ALTER TABLE "doc_sequences" ALTER COLUMN "doc_type" TYPE "document_type_new" USING ("doc_type"::text::"document_type_new");
ALTER TABLE "approval_rules" ALTER COLUMN "doc_type" TYPE "document_type_new" USING ("doc_type"::text::"document_type_new");
ALTER TYPE "document_type" RENAME TO "document_type_old";
ALTER TYPE "document_type_new" RENAME TO "document_type";
DROP TYPE "public"."document_type_old";
COMMIT;

-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "is_system_unknown_owner" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "document_line_rolls" ADD COLUMN     "owner_unknown" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "weight_kg" DECIMAL(14,3);

-- AlterTable
ALTER TABLE "document_lines" ADD COLUMN     "owner_unknown" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "documents" ADD COLUMN     "sales_order_id" UUID,
ADD COLUMN     "series_id" UUID,
ADD COLUMN     "target_fabric_origin" "fabric_origin";

-- AlterTable
ALTER TABLE "factories" ADD COLUMN     "series_next_no" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "series_prefix" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "items" ADD COLUMN     "design_id" UUID,
ADD COLUMN     "fabric_origin" "fabric_origin",
ADD COLUMN     "parent_item_id" UUID,
ADD COLUMN     "size" TEXT;

-- AlterTable
ALTER TABLE "workshops" ADD COLUMN     "kind" "workshop_kind" NOT NULL DEFAULT 'WORKSHOP';

-- CreateTable
CREATE TABLE "designs" (
    "id" UUID NOT NULL,
    "serialNo" INTEGER NOT NULL,
    "supplier_design_no" TEXT NOT NULL,
    "supplier_id" UUID,
    "notes" TEXT,
    "meters_per_kg" DECIMAL(10,4),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID,

    CONSTRAINT "designs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "series" (
    "id" UUID NOT NULL,
    "factory_id" UUID NOT NULL,
    "no" INTEGER NOT NULL,
    "customer_id" UUID,
    "is_closed" BOOLEAN NOT NULL DEFAULT false,
    "closed_at" TIMESTAMPTZ(6),
    "closed_by_id" UUID,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID,

    CONSTRAINT "series_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "series_variances" (
    "id" UUID NOT NULL,
    "series_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "qty" DECIMAL(14,3) NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID,

    CONSTRAINT "series_variances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_orders" (
    "id" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "number" INTEGER NOT NULL,
    "customer_id" UUID NOT NULL,
    "date" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notes" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "sales_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_order_lines" (
    "id" UUID NOT NULL,
    "sales_order_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "item_id" UUID NOT NULL,
    "unit" TEXT NOT NULL DEFAULT 'SETS',
    "qty_sets" INTEGER,
    "qty_pieces_by_size" JSONB,
    "note" TEXT,
    "sets_issued" INTEGER NOT NULL DEFAULT 0,
    "pieces_issued" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "sales_order_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_invoices" (
    "id" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "number" INTEGER NOT NULL,
    "issue_document_id" UUID NOT NULL,
    "sales_order_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "date" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "cancel_reason" TEXT,
    "delivery_note_signed_at" TIMESTAMPTZ(6),
    "delivery_note_signed_by_id" UUID,
    "delivery_note_photo_attachment_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "sales_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_invoice_lines" (
    "id" UUID NOT NULL,
    "sales_invoice_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "item_id" UUID NOT NULL,
    "pieces" INTEGER NOT NULL,
    "unit_price" DECIMAL(14,2) NOT NULL,
    "line_total" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "sales_invoice_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "price_list_entries" (
    "id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "customer_type" "customer_type" NOT NULL,
    "unit_price" DECIMAL(14,2) NOT NULL,
    "effective_from" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID,

    CONSTRAINT "price_list_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "global_sequences" (
    "kind" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "last_number" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "global_sequences_pkey" PRIMARY KEY ("kind","year")
);

-- CreateIndex
CREATE UNIQUE INDEX "designs_serialNo_key" ON "designs"("serialNo");

-- CreateIndex
CREATE UNIQUE INDEX "designs_supplier_design_no_key" ON "designs"("supplier_design_no");

-- CreateIndex
CREATE INDEX "designs_supplier_id_idx" ON "designs"("supplier_id");

-- CreateIndex
CREATE INDEX "designs_created_by_id_idx" ON "designs"("created_by_id");

-- CreateIndex
CREATE INDEX "series_customer_id_idx" ON "series"("customer_id");

-- CreateIndex
CREATE INDEX "series_created_by_id_idx" ON "series"("created_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "series_factory_id_no_key" ON "series"("factory_id", "no");

-- CreateIndex
CREATE INDEX "series_variances_series_id_idx" ON "series_variances"("series_id");

-- CreateIndex
CREATE INDEX "series_variances_item_id_idx" ON "series_variances"("item_id");

-- CreateIndex
CREATE INDEX "series_variances_created_by_id_idx" ON "series_variances"("created_by_id");

-- CreateIndex
CREATE INDEX "sales_orders_customer_id_idx" ON "sales_orders"("customer_id");

-- CreateIndex
CREATE INDEX "sales_orders_status_idx" ON "sales_orders"("status");

-- CreateIndex
CREATE INDEX "sales_orders_created_by_id_idx" ON "sales_orders"("created_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_orders_year_number_key" ON "sales_orders"("year", "number");

-- CreateIndex
CREATE INDEX "sales_order_lines_item_id_idx" ON "sales_order_lines"("item_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_order_lines_sales_order_id_line_no_key" ON "sales_order_lines"("sales_order_id", "line_no");

-- CreateIndex
CREATE UNIQUE INDEX "sales_invoices_issue_document_id_key" ON "sales_invoices"("issue_document_id");

-- CreateIndex
CREATE INDEX "sales_invoices_sales_order_id_idx" ON "sales_invoices"("sales_order_id");

-- CreateIndex
CREATE INDEX "sales_invoices_customer_id_idx" ON "sales_invoices"("customer_id");

-- CreateIndex
CREATE INDEX "sales_invoices_created_by_id_idx" ON "sales_invoices"("created_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_invoices_year_number_key" ON "sales_invoices"("year", "number");

-- CreateIndex
CREATE INDEX "sales_invoice_lines_item_id_idx" ON "sales_invoice_lines"("item_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_invoice_lines_sales_invoice_id_line_no_key" ON "sales_invoice_lines"("sales_invoice_id", "line_no");

-- CreateIndex
CREATE INDEX "price_list_entries_item_id_customer_type_effective_from_idx" ON "price_list_entries"("item_id", "customer_type", "effective_from");

-- CreateIndex
CREATE INDEX "price_list_entries_created_by_id_idx" ON "price_list_entries"("created_by_id");

-- CreateIndex
CREATE INDEX "documents_series_id_idx" ON "documents"("series_id");

-- CreateIndex
CREATE INDEX "documents_sales_order_id_idx" ON "documents"("sales_order_id");

-- CreateIndex
CREATE INDEX "items_design_id_idx" ON "items"("design_id");

-- CreateIndex
CREATE INDEX "items_parent_item_id_idx" ON "items"("parent_item_id");

-- AddForeignKey
ALTER TABLE "items" ADD CONSTRAINT "items_design_id_fkey" FOREIGN KEY ("design_id") REFERENCES "designs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "items" ADD CONSTRAINT "items_parent_item_id_fkey" FOREIGN KEY ("parent_item_id") REFERENCES "items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_series_id_fkey" FOREIGN KEY ("series_id") REFERENCES "series"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_sales_order_id_fkey" FOREIGN KEY ("sales_order_id") REFERENCES "sales_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "designs" ADD CONSTRAINT "designs_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "designs" ADD CONSTRAINT "designs_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "series" ADD CONSTRAINT "series_factory_id_fkey" FOREIGN KEY ("factory_id") REFERENCES "factories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "series" ADD CONSTRAINT "series_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "series" ADD CONSTRAINT "series_closed_by_id_fkey" FOREIGN KEY ("closed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "series" ADD CONSTRAINT "series_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "series_variances" ADD CONSTRAINT "series_variances_series_id_fkey" FOREIGN KEY ("series_id") REFERENCES "series"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "series_variances" ADD CONSTRAINT "series_variances_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "series_variances" ADD CONSTRAINT "series_variances_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_lines" ADD CONSTRAINT "sales_order_lines_sales_order_id_fkey" FOREIGN KEY ("sales_order_id") REFERENCES "sales_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_lines" ADD CONSTRAINT "sales_order_lines_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_invoices" ADD CONSTRAINT "sales_invoices_issue_document_id_fkey" FOREIGN KEY ("issue_document_id") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_invoices" ADD CONSTRAINT "sales_invoices_sales_order_id_fkey" FOREIGN KEY ("sales_order_id") REFERENCES "sales_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_invoices" ADD CONSTRAINT "sales_invoices_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_invoices" ADD CONSTRAINT "sales_invoices_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_invoices" ADD CONSTRAINT "sales_invoices_delivery_note_signed_by_id_fkey" FOREIGN KEY ("delivery_note_signed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_invoice_lines" ADD CONSTRAINT "sales_invoice_lines_sales_invoice_id_fkey" FOREIGN KEY ("sales_invoice_id") REFERENCES "sales_invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_invoice_lines" ADD CONSTRAINT "sales_invoice_lines_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_list_entries" ADD CONSTRAINT "price_list_entries_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_list_entries" ADD CONSTRAINT "price_list_entries_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Sprint 5, 0b.2: the factory's colors moved from 2-digit to 3-digit codes ("01" -> "001").
-- Idempotent: lpad on an already-3-digit code is a no-op.
UPDATE "colors" SET "code" = lpad("code", 3, '0');

