-- CreateTable
CREATE TABLE "series_plan_lines" (
    "id" UUID NOT NULL,
    "series_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "planned_qty" INTEGER NOT NULL,

    CONSTRAINT "series_plan_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "series_plan_lines_series_id_item_id_key" ON "series_plan_lines"("series_id", "item_id");

-- CreateIndex
CREATE INDEX "series_plan_lines_item_id_idx" ON "series_plan_lines"("item_id");

-- AddForeignKey
ALTER TABLE "series_plan_lines" ADD CONSTRAINT "series_plan_lines_series_id_fkey" FOREIGN KEY ("series_id") REFERENCES "series"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "series_plan_lines" ADD CONSTRAINT "series_plan_lines_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
