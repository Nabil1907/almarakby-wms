-- CreateEnum
CREATE TYPE "fabric_issue_kind" AS ENUM ('TO_CUTTING', 'SOLD', 'OUTSIDE_MAKER', 'BACK_TO_CUSTOMER');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "document_type" ADD VALUE 'FABRIC_ISSUE';
ALTER TYPE "document_type" ADD VALUE 'CUTTING_RETURN';

-- AlterTable
ALTER TABLE "document_lines" ADD COLUMN     "diff_decision" TEXT,
ADD COLUMN     "diff_resolved_at" TIMESTAMPTZ(6),
ADD COLUMN     "diff_resolved_by_id" UUID,
ADD COLUMN     "reason" TEXT;

-- AlterTable
ALTER TABLE "documents" ADD COLUMN     "customer_fabric_order_id" UUID,
ADD COLUMN     "fabric_issue_kind" "fabric_issue_kind";

-- AlterTable
ALTER TABLE "series" ADD COLUMN     "customer_fabric_order_id" UUID;

-- CreateTable
CREATE TABLE "customer_fabric_orders" (
    "id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "factory_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "model" TEXT,
    "date" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID,

    CONSTRAINT "customer_fabric_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_fabric_order_lines" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "supplier_color_no" TEXT,
    "expected_meters" DECIMAL(14,3),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_fabric_order_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "customer_fabric_orders_customer_id_idx" ON "customer_fabric_orders"("customer_id");

-- CreateIndex
CREATE INDEX "customer_fabric_orders_created_by_id_idx" ON "customer_fabric_orders"("created_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_fabric_orders_factory_id_number_key" ON "customer_fabric_orders"("factory_id", "number");

-- CreateIndex
CREATE INDEX "customer_fabric_order_lines_order_id_idx" ON "customer_fabric_order_lines"("order_id");

-- CreateIndex
CREATE INDEX "customer_fabric_order_lines_item_id_idx" ON "customer_fabric_order_lines"("item_id");

-- CreateIndex
CREATE INDEX "documents_customer_fabric_order_id_idx" ON "documents"("customer_fabric_order_id");

-- CreateIndex
CREATE INDEX "series_customer_fabric_order_id_idx" ON "series"("customer_fabric_order_id");

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_customer_fabric_order_id_fkey" FOREIGN KEY ("customer_fabric_order_id") REFERENCES "customer_fabric_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_fabric_orders" ADD CONSTRAINT "customer_fabric_orders_factory_id_fkey" FOREIGN KEY ("factory_id") REFERENCES "factories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_fabric_orders" ADD CONSTRAINT "customer_fabric_orders_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_fabric_orders" ADD CONSTRAINT "customer_fabric_orders_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_fabric_order_lines" ADD CONSTRAINT "customer_fabric_order_lines_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "customer_fabric_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_fabric_order_lines" ADD CONSTRAINT "customer_fabric_order_lines_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "series" ADD CONSTRAINT "series_customer_fabric_order_id_fkey" FOREIGN KEY ("customer_fabric_order_id") REFERENCES "customer_fabric_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
