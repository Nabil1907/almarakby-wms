-- Closes the cycle: stock counts, invoices for sold fabric, customer returns, scrap, and rolls weighed before
-- their length is known. It only adds columns, and lifts NOT NULL from two; existing rows keep their values.

-- AlterTable
ALTER TABLE "cost_layers" ADD COLUMN     "origin_layer_id" UUID;

-- AlterTable
ALTER TABLE "document_line_rolls" ADD COLUMN     "source_roll_id" UUID,
ADD COLUMN     "system_movement_id" BIGINT,
ADD COLUMN     "to_count" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "document_lines" ADD COLUMN     "owner_customer_id" UUID,
ADD COLUMN     "source_line_id" UUID,
ADD COLUMN     "system_movement_id" BIGINT,
ADD COLUMN     "to_count" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "documents" ADD COLUMN     "count_category_id" UUID,
ADD COLUMN     "count_round" INTEGER;

-- AlterTable
ALTER TABLE "rolls" ADD COLUMN     "length_pending" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "origin_roll_id" UUID,
ADD COLUMN     "weight_kg" DECIMAL(14,3);

-- AlterTable
ALTER TABLE "sales_invoice_lines" ADD COLUMN     "qty" DECIMAL(14,3),
ALTER COLUMN "pieces" DROP NOT NULL;

-- AlterTable
ALTER TABLE "sales_invoices" ALTER COLUMN "sales_order_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "warehouses" ADD COLUMN     "is_damaged" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "cost_layers_origin_layer_id_idx" ON "cost_layers"("origin_layer_id");

-- CreateIndex
CREATE INDEX "document_line_rolls_source_roll_id_idx" ON "document_line_rolls"("source_roll_id");

-- CreateIndex
CREATE INDEX "document_lines_owner_customer_id_idx" ON "document_lines"("owner_customer_id");

-- CreateIndex
CREATE INDEX "document_lines_source_line_id_idx" ON "document_lines"("source_line_id");

-- CreateIndex
CREATE INDEX "documents_count_category_id_idx" ON "documents"("count_category_id");

-- CreateIndex
CREATE INDEX "rolls_origin_roll_id_idx" ON "rolls"("origin_roll_id");

-- AddForeignKey
ALTER TABLE "rolls" ADD CONSTRAINT "rolls_origin_roll_id_fkey" FOREIGN KEY ("origin_roll_id") REFERENCES "rolls"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_count_category_id_fkey" FOREIGN KEY ("count_category_id") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_lines" ADD CONSTRAINT "document_lines_owner_customer_id_fkey" FOREIGN KEY ("owner_customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_lines" ADD CONSTRAINT "document_lines_source_line_id_fkey" FOREIGN KEY ("source_line_id") REFERENCES "document_lines"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_line_rolls" ADD CONSTRAINT "document_line_rolls_source_roll_id_fkey" FOREIGN KEY ("source_roll_id") REFERENCES "rolls"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cost_layers" ADD CONSTRAINT "cost_layers_origin_layer_id_fkey" FOREIGN KEY ("origin_layer_id") REFERENCES "cost_layers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
