-- Sprint 3, part B: the stock engine's tables.
--
-- Append-only decisions:
--   stock_movements, audit_log  append-only (Sprint 0 triggers, unchanged).
--   cost_layers                 qty_remaining and unit_cost_egp may change; identity columns may not; no DELETE.
--   transit_lots                qty_remaining and unit_cost_egp may change; no DELETE.
--   rolls                       updated in place (remaining length, status, location, cost); no DELETE.

-- AlterTable
ALTER TABLE "rolls" ADD COLUMN     "last_movement_at" TIMESTAMPTZ(6),
ADD COLUMN     "remnant_at" TIMESTAMPTZ(6),
ADD COLUMN     "remnant_by_id" UUID;

-- AlterTable
ALTER TABLE "stock_movements" ADD COLUMN     "cost_layer_id" UUID;

-- AlterTable
ALTER TABLE "warehouses" ADD COLUMN     "live_from" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "cost_layers" (
    "id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "owner_customer_id" UUID,
    "source_document_id" UUID NOT NULL,
    "source_movement_id" BIGINT,
    "qty_in" DECIMAL(14,3) NOT NULL,
    "qty_remaining" DECIMAL(14,3) NOT NULL,
    "unit_cost_egp" DECIMAL(14,2),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cost_layers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transit_lots" (
    "id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "from_warehouse_id" UUID NOT NULL,
    "owner_customer_id" UUID,
    "source_layer_id" UUID NOT NULL,
    "qty" DECIMAL(14,3) NOT NULL,
    "qty_remaining" DECIMAL(14,3) NOT NULL,
    "unit_cost_egp" DECIMAL(14,2),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transit_lots_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "cost_layers_source_movement_id_key" ON "cost_layers"("source_movement_id");

-- CreateIndex
CREATE INDEX "cost_layers_item_id_warehouse_id_owner_customer_id_created__idx" ON "cost_layers"("item_id", "warehouse_id", "owner_customer_id", "created_at");

-- CreateIndex
CREATE INDEX "cost_layers_warehouse_id_idx" ON "cost_layers"("warehouse_id");

-- CreateIndex
CREATE INDEX "cost_layers_owner_customer_id_idx" ON "cost_layers"("owner_customer_id");

-- CreateIndex
CREATE INDEX "cost_layers_source_document_id_idx" ON "cost_layers"("source_document_id");

-- CreateIndex
CREATE INDEX "transit_lots_document_id_item_id_idx" ON "transit_lots"("document_id", "item_id");

-- CreateIndex
CREATE INDEX "transit_lots_item_id_idx" ON "transit_lots"("item_id");

-- CreateIndex
CREATE INDEX "transit_lots_from_warehouse_id_idx" ON "transit_lots"("from_warehouse_id");

-- CreateIndex
CREATE INDEX "transit_lots_owner_customer_id_idx" ON "transit_lots"("owner_customer_id");

-- CreateIndex
CREATE INDEX "transit_lots_source_layer_id_idx" ON "transit_lots"("source_layer_id");

-- CreateIndex
CREATE INDEX "rolls_remnant_by_id_idx" ON "rolls"("remnant_by_id");

-- CreateIndex
CREATE INDEX "stock_movements_cost_layer_id_idx" ON "stock_movements"("cost_layer_id");

-- AddForeignKey
ALTER TABLE "rolls" ADD CONSTRAINT "rolls_remnant_by_id_fkey" FOREIGN KEY ("remnant_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_cost_layer_id_fkey" FOREIGN KEY ("cost_layer_id") REFERENCES "cost_layers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cost_layers" ADD CONSTRAINT "cost_layers_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cost_layers" ADD CONSTRAINT "cost_layers_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cost_layers" ADD CONSTRAINT "cost_layers_owner_customer_id_fkey" FOREIGN KEY ("owner_customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cost_layers" ADD CONSTRAINT "cost_layers_source_document_id_fkey" FOREIGN KEY ("source_document_id") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cost_layers" ADD CONSTRAINT "cost_layers_source_movement_id_fkey" FOREIGN KEY ("source_movement_id") REFERENCES "stock_movements"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transit_lots" ADD CONSTRAINT "transit_lots_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transit_lots" ADD CONSTRAINT "transit_lots_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transit_lots" ADD CONSTRAINT "transit_lots_from_warehouse_id_fkey" FOREIGN KEY ("from_warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transit_lots" ADD CONSTRAINT "transit_lots_owner_customer_id_fkey" FOREIGN KEY ("owner_customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transit_lots" ADD CONSTRAINT "transit_lots_source_layer_id_fkey" FOREIGN KEY ("source_layer_id") REFERENCES "cost_layers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Roll codes: T- plus a 6-digit number from roll_code_seq. Existing rolls are renumbered in creation order.
CREATE SEQUENCE roll_code_seq START 1;

WITH numbered AS (
  SELECT id, row_number() OVER (ORDER BY created_at, code) AS n FROM rolls
)
UPDATE rolls r SET code = 'T-' || lpad(numbered.n::text, 6, '0') FROM numbered WHERE numbered.id = r.id;

SELECT setval('roll_code_seq', GREATEST((SELECT count(*) FROM rolls), 1), (SELECT count(*) FROM rolls) > 0);

-- Quantities can never go negative anywhere.
ALTER TABLE cost_layers
  ADD CONSTRAINT cost_layers_qty_in_positive CHECK (qty_in > 0),
  ADD CONSTRAINT cost_layers_remaining_range CHECK (qty_remaining >= 0 AND qty_remaining <= qty_in);

ALTER TABLE transit_lots
  ADD CONSTRAINT transit_lots_qty_positive CHECK (qty > 0),
  ADD CONSTRAINT transit_lots_remaining_range CHECK (qty_remaining >= 0 AND qty_remaining <= qty);

-- Layers: no delete, and only the remaining quantity, the cost and the source movement link may change.
CREATE OR REPLACE FUNCTION cost_layers_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'table "cost_layers" does not allow DELETE' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.item_id IS DISTINCT FROM OLD.item_id
     OR NEW.warehouse_id IS DISTINCT FROM OLD.warehouse_id
     OR NEW.owner_customer_id IS DISTINCT FROM OLD.owner_customer_id
     OR NEW.source_document_id IS DISTINCT FROM OLD.source_document_id
     OR NEW.qty_in IS DISTINCT FROM OLD.qty_in
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR (OLD.source_movement_id IS NOT NULL AND NEW.source_movement_id IS DISTINCT FROM OLD.source_movement_id) THEN
    RAISE EXCEPTION 'cost_layers: only qty_remaining and unit_cost_egp may change' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER cost_layers_guard BEFORE UPDATE OR DELETE ON cost_layers
  FOR EACH ROW EXECUTE FUNCTION cost_layers_guard();

CREATE OR REPLACE FUNCTION forbid_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'table "%" does not allow DELETE', TG_TABLE_NAME USING ERRCODE = 'integrity_constraint_violation';
END;
$$;

CREATE TRIGGER transit_lots_no_delete BEFORE DELETE ON transit_lots FOR EACH ROW EXECUTE FUNCTION forbid_delete();
CREATE TRIGGER rolls_no_delete BEFORE DELETE ON rolls FOR EACH ROW EXECUTE FUNCTION forbid_delete();

-- The engine's rule "the balance of a roll item is the sum of its rolls" is checked by StockIntegrityService, not here.
