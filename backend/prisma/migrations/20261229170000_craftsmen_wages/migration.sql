-- CreateEnum
CREATE TYPE "wage_advance_kind" AS ENUM ('POCKET', 'ADVANCE');

-- CreateTable
CREATE TABLE "wage_prices" (
    "id" UUID NOT NULL,
    "step_id" UUID NOT NULL,
    "price" DECIMAL(14,2) NOT NULL,
    "from_week" DATE NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by_id" UUID NOT NULL,

    CONSTRAINT "wage_prices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wage_advances" (
    "id" UUID NOT NULL,
    "worker_id" UUID NOT NULL,
    "kind" "wage_advance_kind" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "taken_on" DATE NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by_id" UUID,
    "cancel_reason" TEXT,

    CONSTRAINT "wage_advances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wage_settlements" (
    "id" UUID NOT NULL,
    "worker_id" UUID NOT NULL,
    "factory_id" UUID NOT NULL,
    "week_from" DATE NOT NULL,
    "week_to" DATE NOT NULL,
    "pieces" INTEGER NOT NULL,
    "piece_pay" DECIMAL(14,2) NOT NULL,
    "pocket_money" DECIMAL(14,2) NOT NULL,
    "advances" DECIMAL(14,2) NOT NULL,
    "before" DECIMAL(14,2) NOT NULL,
    "net" DECIMAL(14,2) NOT NULL,
    "paid_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paid_by_id" UUID NOT NULL,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by_id" UUID,
    "cancel_reason" TEXT,

    CONSTRAINT "wage_settlements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wage_settlement_outputs" (
    "id" UUID NOT NULL,
    "settlement_id" UUID NOT NULL,
    "output_id" UUID NOT NULL,
    "price" DECIMAL(14,2) NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "is_live" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "wage_settlement_outputs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wage_settlement_advances" (
    "id" UUID NOT NULL,
    "settlement_id" UUID NOT NULL,
    "advance_id" UUID NOT NULL,
    "is_live" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "wage_settlement_advances_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "wage_prices_updated_by_id_idx" ON "wage_prices"("updated_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "wage_prices_step_id_from_week_key" ON "wage_prices"("step_id", "from_week");

-- CreateIndex
CREATE INDEX "wage_advances_worker_id_taken_on_idx" ON "wage_advances"("worker_id", "taken_on");

-- CreateIndex
CREATE INDEX "wage_advances_taken_on_idx" ON "wage_advances"("taken_on");

-- CreateIndex
CREATE INDEX "wage_advances_created_by_id_idx" ON "wage_advances"("created_by_id");

-- CreateIndex
CREATE INDEX "wage_advances_cancelled_by_id_idx" ON "wage_advances"("cancelled_by_id");

-- CreateIndex
CREATE INDEX "wage_settlements_worker_id_week_from_idx" ON "wage_settlements"("worker_id", "week_from");

-- CreateIndex
CREATE INDEX "wage_settlements_factory_id_week_from_idx" ON "wage_settlements"("factory_id", "week_from");

-- CreateIndex
CREATE INDEX "wage_settlements_paid_by_id_idx" ON "wage_settlements"("paid_by_id");

-- CreateIndex
CREATE INDEX "wage_settlements_cancelled_by_id_idx" ON "wage_settlements"("cancelled_by_id");

-- CreateIndex
CREATE INDEX "wage_settlement_outputs_settlement_id_idx" ON "wage_settlement_outputs"("settlement_id");

-- CreateIndex
CREATE INDEX "wage_settlement_outputs_output_id_idx" ON "wage_settlement_outputs"("output_id");

-- CreateIndex
CREATE INDEX "wage_settlement_advances_settlement_id_idx" ON "wage_settlement_advances"("settlement_id");

-- CreateIndex
CREATE INDEX "wage_settlement_advances_advance_id_idx" ON "wage_settlement_advances"("advance_id");

-- AddForeignKey
ALTER TABLE "wage_prices" ADD CONSTRAINT "wage_prices_step_id_fkey" FOREIGN KEY ("step_id") REFERENCES "production_steps"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wage_prices" ADD CONSTRAINT "wage_prices_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wage_advances" ADD CONSTRAINT "wage_advances_worker_id_fkey" FOREIGN KEY ("worker_id") REFERENCES "workers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wage_advances" ADD CONSTRAINT "wage_advances_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wage_advances" ADD CONSTRAINT "wage_advances_cancelled_by_id_fkey" FOREIGN KEY ("cancelled_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wage_settlements" ADD CONSTRAINT "wage_settlements_worker_id_fkey" FOREIGN KEY ("worker_id") REFERENCES "workers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wage_settlements" ADD CONSTRAINT "wage_settlements_factory_id_fkey" FOREIGN KEY ("factory_id") REFERENCES "factories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wage_settlements" ADD CONSTRAINT "wage_settlements_paid_by_id_fkey" FOREIGN KEY ("paid_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wage_settlements" ADD CONSTRAINT "wage_settlements_cancelled_by_id_fkey" FOREIGN KEY ("cancelled_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wage_settlement_outputs" ADD CONSTRAINT "wage_settlement_outputs_settlement_id_fkey" FOREIGN KEY ("settlement_id") REFERENCES "wage_settlements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wage_settlement_outputs" ADD CONSTRAINT "wage_settlement_outputs_output_id_fkey" FOREIGN KEY ("output_id") REFERENCES "production_outputs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wage_settlement_advances" ADD CONSTRAINT "wage_settlement_advances_settlement_id_fkey" FOREIGN KEY ("settlement_id") REFERENCES "wage_settlements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wage_settlement_advances" ADD CONSTRAINT "wage_settlement_advances_advance_id_fkey" FOREIGN KEY ("advance_id") REFERENCES "wage_advances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- What Prisma cannot express.

-- A price starts on a Saturday, like the week it is for.
ALTER TABLE wage_prices
  ADD CONSTRAINT wage_prices_price_positive CHECK (price > 0),
  ADD CONSTRAINT wage_prices_from_saturday CHECK (extract(dow FROM from_week) = 6);

ALTER TABLE wage_advances
  ADD CONSTRAINT wage_advances_amount_positive CHECK (amount > 0),
  ADD CONSTRAINT wage_advances_cancelled CHECK (num_nonnulls(cancelled_at, cancelled_by_id, cancel_reason) IN (0, 3));
CREATE UNIQUE INDEX wage_advances_one_live_key ON wage_advances (worker_id, taken_on, kind) WHERE cancelled_at IS NULL;

ALTER TABLE wage_settlements
  ADD CONSTRAINT wage_settlements_week CHECK (extract(dow FROM week_from) = 6 AND week_to = week_from + 6),
  ADD CONSTRAINT wage_settlements_net_positive CHECK (net > 0),
  ADD CONSTRAINT wage_settlements_adds_up CHECK (net = piece_pay - pocket_money - advances + before),
  ADD CONSTRAINT wage_settlements_cancelled CHECK (num_nonnulls(cancelled_at, cancelled_by_id, cancel_reason) IN (0, 3));
CREATE UNIQUE INDEX wage_settlements_one_live_key ON wage_settlements (worker_id, week_from) WHERE cancelled_at IS NULL;

-- Nothing is ever paid, or taken off, twice.
CREATE UNIQUE INDEX wage_settlement_outputs_one_live_key ON wage_settlement_outputs (output_id) WHERE is_live;
CREATE UNIQUE INDEX wage_settlement_advances_one_live_key ON wage_settlement_advances (advance_id) WHERE is_live;

-- Money that was taken or paid is never rewritten: a row can only be cancelled, once.
CREATE FUNCTION wages_only_cancel() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  free text[] := ARRAY['cancelled_at', 'cancelled_by_id', 'cancel_reason', 'is_live'];
  was jsonb := to_jsonb(OLD);
BEGIN
  IF was ->> 'cancelled_at' IS NOT NULL OR was ->> 'is_live' = 'false'
     OR (to_jsonb(NEW) - free) <> (was - free) THEN
    RAISE EXCEPTION 'table "%": a row can only be cancelled, once', TG_TABLE_NAME
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wage_advances', 'wage_settlements', 'wage_settlement_outputs', 'wage_settlement_advances'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION wages_only_cancel()', t || '_only_cancel', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION forbid_update_delete()', t || '_no_delete', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION forbid_update_delete()', t || '_no_truncate', t);
  END LOOP;
END;
$$;
