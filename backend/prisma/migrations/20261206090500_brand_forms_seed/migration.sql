-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "code" TEXT;

-- AlterTable
ALTER TABLE "documents" ADD COLUMN     "paper_serial_no" TEXT,
ADD COLUMN     "recipient_doc_no" TEXT,
ADD COLUMN     "supplier_delivery_no" TEXT;

-- AlterTable
ALTER TABLE "items" ADD COLUMN     "color_id" UUID,
ADD COLUMN     "customer_id" UUID,
ADD COLUMN     "design_no" TEXT;

-- CreateTable
CREATE TABLE "colors" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name_ar" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "hex" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "colors_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "colors_code_key" ON "colors"("code");

-- CreateIndex
CREATE UNIQUE INDEX "customers_code_key" ON "customers"("code");

-- CreateIndex
CREATE INDEX "items_color_id_idx" ON "items"("color_id");

-- CreateIndex
CREATE INDEX "items_customer_id_idx" ON "items"("customer_id");

-- CreateIndex
CREATE INDEX "items_design_no_idx" ON "items"("design_no");

-- AddForeignKey
ALTER TABLE "items" ADD CONSTRAINT "items_color_id_fkey" FOREIGN KEY ("color_id") REFERENCES "colors"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "items" ADD CONSTRAINT "items_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

