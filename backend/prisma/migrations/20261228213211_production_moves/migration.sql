-- CreateEnum
CREATE TYPE "production_move_kind" AS ENUM ('START', 'FORWARD', 'BACK', 'ADJUST', 'WASTE', 'TO_STORE', 'REVERSAL');

-- CreateTable
CREATE TABLE "production_moves" (
    "id" UUID NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    "series_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "part" "production_part" NOT NULL,
    "kind" "production_move_kind" NOT NULL,
    "from_stage_id" UUID,
    "to_stage_id" UUID,
    "supervisor_id" UUID,
    "note" TEXT,
    "reverses_move_id" UUID,
    "client_request_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL,

    CONSTRAINT "production_moves_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "production_move_lines" (
    "id" UUID NOT NULL,
    "move_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "qty" INTEGER NOT NULL,

    CONSTRAINT "production_move_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "production_balances" (
    "id" UUID NOT NULL,
    "series_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "part" "production_part" NOT NULL,
    "stage_id" UUID NOT NULL,
    "qty" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "production_balances_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "production_moves_seq_key" ON "production_moves"("seq");

-- CreateIndex
CREATE UNIQUE INDEX "production_moves_reverses_move_id_key" ON "production_moves"("reverses_move_id");

-- CreateIndex
CREATE INDEX "production_moves_series_id_item_id_part_seq_idx" ON "production_moves"("series_id", "item_id", "part", "seq");

-- CreateIndex
CREATE INDEX "production_moves_item_id_idx" ON "production_moves"("item_id");

-- CreateIndex
CREATE INDEX "production_moves_from_stage_id_idx" ON "production_moves"("from_stage_id");

-- CreateIndex
CREATE INDEX "production_moves_to_stage_id_idx" ON "production_moves"("to_stage_id");

-- CreateIndex
CREATE INDEX "production_moves_supervisor_id_idx" ON "production_moves"("supervisor_id");

-- CreateIndex
CREATE INDEX "production_moves_created_by_id_idx" ON "production_moves"("created_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "production_moves_client_request_id_part_key" ON "production_moves"("client_request_id", "part");

-- CreateIndex
CREATE INDEX "production_move_lines_item_id_idx" ON "production_move_lines"("item_id");

-- CreateIndex
CREATE UNIQUE INDEX "production_move_lines_move_id_item_id_key" ON "production_move_lines"("move_id", "item_id");

-- CreateIndex
CREATE INDEX "production_balances_item_id_idx" ON "production_balances"("item_id");

-- CreateIndex
CREATE INDEX "production_balances_stage_id_idx" ON "production_balances"("stage_id");

-- CreateIndex
CREATE UNIQUE INDEX "production_balances_series_id_item_id_part_stage_id_key" ON "production_balances"("series_id", "item_id", "part", "stage_id");

-- AddForeignKey
ALTER TABLE "production_moves" ADD CONSTRAINT "production_moves_series_id_fkey" FOREIGN KEY ("series_id") REFERENCES "series"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_moves" ADD CONSTRAINT "production_moves_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_moves" ADD CONSTRAINT "production_moves_from_stage_id_fkey" FOREIGN KEY ("from_stage_id") REFERENCES "production_stages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_moves" ADD CONSTRAINT "production_moves_to_stage_id_fkey" FOREIGN KEY ("to_stage_id") REFERENCES "production_stages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_moves" ADD CONSTRAINT "production_moves_supervisor_id_fkey" FOREIGN KEY ("supervisor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_moves" ADD CONSTRAINT "production_moves_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_moves" ADD CONSTRAINT "production_moves_reverses_move_id_fkey" FOREIGN KEY ("reverses_move_id") REFERENCES "production_moves"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_move_lines" ADD CONSTRAINT "production_move_lines_move_id_fkey" FOREIGN KEY ("move_id") REFERENCES "production_moves"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_move_lines" ADD CONSTRAINT "production_move_lines_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_balances" ADD CONSTRAINT "production_balances_series_id_fkey" FOREIGN KEY ("series_id") REFERENCES "series"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_balances" ADD CONSTRAINT "production_balances_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_balances" ADD CONSTRAINT "production_balances_stage_id_fkey" FOREIGN KEY ("stage_id") REFERENCES "production_stages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Prisma cannot express the rest.

ALTER TABLE production_balances
  ADD CONSTRAINT production_balances_qty_nonneg CHECK (qty >= 0);

ALTER TABLE production_move_lines
  ADD CONSTRAINT production_move_lines_qty_not_zero CHECK (qty <> 0);

-- Each kind of move has its own ends, and only a reversal points at another move.
ALTER TABLE production_moves
  ADD CONSTRAINT production_moves_ends CHECK (
    CASE kind
      WHEN 'START'    THEN from_stage_id IS NULL     AND to_stage_id IS NOT NULL
      WHEN 'ADJUST'   THEN from_stage_id IS NULL     AND to_stage_id IS NOT NULL
      WHEN 'WASTE'    THEN from_stage_id IS NOT NULL AND to_stage_id IS NULL
      WHEN 'TO_STORE' THEN from_stage_id IS NOT NULL AND to_stage_id IS NULL
      WHEN 'REVERSAL' THEN from_stage_id IS NOT NULL OR to_stage_id IS NOT NULL
      ELSE from_stage_id IS NOT NULL AND to_stage_id IS NOT NULL AND from_stage_id <> to_stage_id
    END
  ),
  ADD CONSTRAINT production_moves_reversal CHECK ((kind = 'REVERSAL') = (reverses_move_id IS NOT NULL));

-- The ledger is append-only, like stock_movements.
CREATE TRIGGER production_moves_append_only
  BEFORE UPDATE OR DELETE ON production_moves
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER production_moves_no_truncate
  BEFORE TRUNCATE ON production_moves
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER production_move_lines_append_only
  BEFORE UPDATE OR DELETE ON production_move_lines
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER production_move_lines_no_truncate
  BEFORE TRUNCATE ON production_move_lines
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_update_delete();
