-- CreateTable
CREATE TABLE "production_tags" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "series_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "part" "production_part" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL,

    CONSTRAINT "production_tags_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "production_tags_code_key" ON "production_tags"("code");

-- CreateIndex
CREATE INDEX "production_tags_item_id_idx" ON "production_tags"("item_id");

-- CreateIndex
CREATE INDEX "production_tags_created_by_id_idx" ON "production_tags"("created_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "production_tags_series_id_item_id_part_key" ON "production_tags"("series_id", "item_id", "part");

-- AddForeignKey
ALTER TABLE "production_tags" ADD CONSTRAINT "production_tags_series_id_fkey" FOREIGN KEY ("series_id") REFERENCES "series"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_tags" ADD CONSTRAINT "production_tags_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_tags" ADD CONSTRAINT "production_tags_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- What Prisma cannot express: a code is on paper in the factory, so its row never changes.
ALTER TABLE production_tags
  ADD CONSTRAINT production_tags_code_shape CHECK (code ~ '^[2-9A-HJKMNP-TV-Z]{8}$');
CREATE TRIGGER production_tags_append_only
  BEFORE UPDATE OR DELETE ON production_tags
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER production_tags_no_truncate
  BEFORE TRUNCATE ON production_tags
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_update_delete();
