-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "movement_type" ADD VALUE 'RECLASSIFY_OUT';
ALTER TYPE "movement_type" ADD VALUE 'RECLASSIFY_IN';

-- AlterTable
ALTER TABLE "document_lines" ADD COLUMN     "to_item_id" UUID;

-- AlterTable
ALTER TABLE "rolls" ADD COLUMN     "owner_unknown" BOOLEAN NOT NULL DEFAULT false;

-- AddForeignKey
ALTER TABLE "document_lines" ADD CONSTRAINT "document_lines_to_item_id_fkey" FOREIGN KEY ("to_item_id") REFERENCES "items"("id") ON DELETE SET NULL ON UPDATE CASCADE;
