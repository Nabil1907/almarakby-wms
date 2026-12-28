-- CreateTable
CREATE TABLE "production_outputs" (
    "id" UUID NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    "workstation_id" UUID NOT NULL,
    "worker_id" UUID NOT NULL,
    "step_id" UUID NOT NULL,
    "series_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "qty" INTEGER NOT NULL,
    "work_date" DATE NOT NULL,
    "reverses_output_id" UUID,
    "note" TEXT,
    "client_request_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL,

    CONSTRAINT "production_outputs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "production_outputs_seq_key" ON "production_outputs"("seq");

-- CreateIndex
CREATE INDEX "production_outputs_series_id_item_id_step_id_idx" ON "production_outputs"("series_id", "item_id", "step_id");

-- CreateIndex
CREATE INDEX "production_outputs_work_date_idx" ON "production_outputs"("work_date");

-- CreateIndex
CREATE INDEX "production_outputs_workstation_id_work_date_idx" ON "production_outputs"("workstation_id", "work_date");

-- CreateIndex
CREATE INDEX "production_outputs_worker_id_work_date_idx" ON "production_outputs"("worker_id", "work_date");

-- CreateIndex
CREATE INDEX "production_outputs_step_id_idx" ON "production_outputs"("step_id");

-- CreateIndex
CREATE INDEX "production_outputs_item_id_idx" ON "production_outputs"("item_id");

-- CreateIndex
CREATE INDEX "production_outputs_reverses_output_id_idx" ON "production_outputs"("reverses_output_id");

-- CreateIndex
CREATE INDEX "production_outputs_client_request_id_idx" ON "production_outputs"("client_request_id");

-- CreateIndex
CREATE INDEX "production_outputs_created_by_id_idx" ON "production_outputs"("created_by_id");

-- AddForeignKey
ALTER TABLE "production_outputs" ADD CONSTRAINT "production_outputs_workstation_id_fkey" FOREIGN KEY ("workstation_id") REFERENCES "workstations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_outputs" ADD CONSTRAINT "production_outputs_worker_id_fkey" FOREIGN KEY ("worker_id") REFERENCES "workers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_outputs" ADD CONSTRAINT "production_outputs_step_id_fkey" FOREIGN KEY ("step_id") REFERENCES "production_steps"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_outputs" ADD CONSTRAINT "production_outputs_series_id_fkey" FOREIGN KEY ("series_id") REFERENCES "series"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_outputs" ADD CONSTRAINT "production_outputs_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_outputs" ADD CONSTRAINT "production_outputs_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_outputs" ADD CONSTRAINT "production_outputs_reverses_output_id_fkey" FOREIGN KEY ("reverses_output_id") REFERENCES "production_outputs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Prisma cannot express the rest.

-- A lower count is a negative row that takes from an earlier one.
ALTER TABLE production_outputs
  ADD CONSTRAINT production_outputs_qty_not_zero CHECK (qty <> 0),
  ADD CONSTRAINT production_outputs_reversal CHECK ((qty < 0) = (reverses_output_id IS NOT NULL));

-- The ledger is append-only, like stock_movements.
CREATE TRIGGER production_outputs_append_only
  BEFORE UPDATE OR DELETE ON production_outputs
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER production_outputs_no_truncate
  BEFORE TRUNCATE ON production_outputs
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_update_delete();
