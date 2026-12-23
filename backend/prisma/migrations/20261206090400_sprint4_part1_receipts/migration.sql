-- CreateEnum
CREATE TYPE "shortage_decision_type" AS ENUM ('ACCEPT', 'CLAIM_SUPPLIER');

-- AlterTable
ALTER TABLE "documents" ADD COLUMN     "confirmed_at" TIMESTAMPTZ(6),
ADD COLUMN     "confirmed_by_id" UUID,
ADD COLUMN     "container_no" TEXT,
ADD COLUMN     "duplicate_invoice_reason" TEXT,
ADD COLUMN     "returned_at" TIMESTAMPTZ(6),
ADD COLUMN     "returned_by_id" UUID,
ADD COLUMN     "returned_reason" TEXT;

-- CreateTable
CREATE TABLE "shortage_decisions" (
    "id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "decision" "shortage_decision_type" NOT NULL,
    "shortage_snapshot" JSONB NOT NULL,
    "claim_note" TEXT,
    "decided_by_id" UUID NOT NULL,
    "decided_at" TIMESTAMPTZ(6) NOT NULL,
    "via_delegation" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shortage_decisions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "shortage_decisions_document_id_key" ON "shortage_decisions"("document_id");

-- CreateIndex
CREATE INDEX "shortage_decisions_decided_by_id_idx" ON "shortage_decisions"("decided_by_id");

-- CreateIndex
CREATE INDEX "documents_container_no_idx" ON "documents"("container_no");

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_returned_by_id_fkey" FOREIGN KEY ("returned_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_confirmed_by_id_fkey" FOREIGN KEY ("confirmed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shortage_decisions" ADD CONSTRAINT "shortage_decisions_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shortage_decisions" ADD CONSTRAINT "shortage_decisions_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
