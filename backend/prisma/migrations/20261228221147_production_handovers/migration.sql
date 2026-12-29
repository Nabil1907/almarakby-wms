-- CreateEnum
CREATE TYPE "production_handover_status" AS ENUM ('PENDING', 'CONFIRMED', 'CANCELLED');

-- AlterTable
ALTER TABLE "production_moves" ADD COLUMN     "handover_id" UUID;

-- CreateTable
CREATE TABLE "production_handovers" (
    "id" UUID NOT NULL,
    "series_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "status" "production_handover_status" NOT NULL DEFAULT 'PENDING',
    "document_id" UUID,
    "note" TEXT,
    "client_request_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL,
    "closed_at" TIMESTAMPTZ(6),
    "closed_by_id" UUID,

    CONSTRAINT "production_handovers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "production_handover_lines" (
    "id" UUID NOT NULL,
    "handover_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "qty_sent" INTEGER NOT NULL,
    "qty_received" INTEGER,

    CONSTRAINT "production_handover_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "production_handovers_document_id_key" ON "production_handovers"("document_id");

-- CreateIndex
CREATE UNIQUE INDEX "production_handovers_client_request_id_key" ON "production_handovers"("client_request_id");

-- CreateIndex
CREATE INDEX "production_handovers_series_id_item_id_status_idx" ON "production_handovers"("series_id", "item_id", "status");

-- CreateIndex
CREATE INDEX "production_handovers_warehouse_id_status_idx" ON "production_handovers"("warehouse_id", "status");

-- CreateIndex
CREATE INDEX "production_handovers_item_id_idx" ON "production_handovers"("item_id");

-- CreateIndex
CREATE INDEX "production_handovers_created_by_id_idx" ON "production_handovers"("created_by_id");

-- CreateIndex
CREATE INDEX "production_handovers_closed_by_id_idx" ON "production_handovers"("closed_by_id");

-- CreateIndex
CREATE INDEX "production_handover_lines_item_id_idx" ON "production_handover_lines"("item_id");

-- CreateIndex
CREATE UNIQUE INDEX "production_handover_lines_handover_id_item_id_key" ON "production_handover_lines"("handover_id", "item_id");

-- CreateIndex
CREATE INDEX "production_moves_handover_id_idx" ON "production_moves"("handover_id");

-- AddForeignKey
ALTER TABLE "production_moves" ADD CONSTRAINT "production_moves_handover_id_fkey" FOREIGN KEY ("handover_id") REFERENCES "production_handovers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_handovers" ADD CONSTRAINT "production_handovers_series_id_fkey" FOREIGN KEY ("series_id") REFERENCES "series"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_handovers" ADD CONSTRAINT "production_handovers_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_handovers" ADD CONSTRAINT "production_handovers_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_handovers" ADD CONSTRAINT "production_handovers_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_handovers" ADD CONSTRAINT "production_handovers_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_handovers" ADD CONSTRAINT "production_handovers_closed_by_id_fkey" FOREIGN KEY ("closed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_handover_lines" ADD CONSTRAINT "production_handover_lines_handover_id_fkey" FOREIGN KEY ("handover_id") REFERENCES "production_handovers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_handover_lines" ADD CONSTRAINT "production_handover_lines_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Prisma cannot express the rest.

ALTER TABLE production_handover_lines
  ADD CONSTRAINT production_handover_lines_qty CHECK (
    qty_sent > 0 AND (qty_received IS NULL OR qty_received BETWEEN 0 AND qty_sent));

-- Waiting, or closed by somebody; and only a counted one has its receipt.
ALTER TABLE production_handovers
  ADD CONSTRAINT production_handovers_state CHECK (
    (status = 'PENDING') = (closed_at IS NULL) AND (closed_at IS NULL) = (closed_by_id IS NULL)
    AND (status = 'CONFIRMED') = (document_id IS NOT NULL));

-- Pieces enter the store only through a hand-over that was counted.
ALTER TABLE production_moves
  ADD CONSTRAINT production_moves_handover CHECK ((kind = 'TO_STORE') = (handover_id IS NOT NULL));
