-- Sprint 3: opening-balance drafts (a location and an optional cost on document lines / roll rows)
-- and a sequence that gives DRAFT documents a temporary negative number (the real number is taken at posting).
-- AlterTable
ALTER TABLE "document_line_rolls" ADD COLUMN     "location_id" UUID,
ADD COLUMN     "unit_cost_egp" DECIMAL(14,2);

-- AlterTable
ALTER TABLE "document_lines" ADD COLUMN     "location_id" UUID,
ADD COLUMN     "unit_cost_egp" DECIMAL(14,2);

-- CreateIndex
CREATE INDEX "document_line_rolls_location_id_idx" ON "document_line_rolls"("location_id");

-- CreateIndex
CREATE INDEX "document_lines_location_id_idx" ON "document_lines"("location_id");

-- AddForeignKey
ALTER TABLE "document_lines" ADD CONSTRAINT "document_lines_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_line_rolls" ADD CONSTRAINT "document_line_rolls_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Drafts have no number yet; the (factory, type, year, number) unique needs one, so a draft gets -nextval and
-- posting replaces it with the number from NumberingService.
CREATE SEQUENCE IF NOT EXISTS draft_doc_seq;
