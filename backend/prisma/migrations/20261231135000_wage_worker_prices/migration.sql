-- CreateTable
CREATE TABLE "wage_worker_prices" (
    "id" UUID NOT NULL,
    "worker_id" UUID NOT NULL,
    "step_id" UUID NOT NULL,
    "price" DECIMAL(14,2),
    "from_week" DATE NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by_id" UUID NOT NULL,

    CONSTRAINT "wage_worker_prices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "wage_worker_prices_step_id_idx" ON "wage_worker_prices"("step_id");

-- CreateIndex
CREATE INDEX "wage_worker_prices_updated_by_id_idx" ON "wage_worker_prices"("updated_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "wage_worker_prices_worker_id_step_id_from_week_key" ON "wage_worker_prices"("worker_id", "step_id", "from_week");

-- AddForeignKey
ALTER TABLE "wage_worker_prices" ADD CONSTRAINT "wage_worker_prices_worker_id_fkey" FOREIGN KEY ("worker_id") REFERENCES "workers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wage_worker_prices" ADD CONSTRAINT "wage_worker_prices_step_id_fkey" FOREIGN KEY ("step_id") REFERENCES "production_steps"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wage_worker_prices" ADD CONSTRAINT "wage_worker_prices_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- What Prisma cannot express: as for wage_prices. No price means the step's own price again.
ALTER TABLE wage_worker_prices
  ADD CONSTRAINT wage_worker_prices_price_positive CHECK (price > 0),
  ADD CONSTRAINT wage_worker_prices_from_saturday CHECK (extract(dow FROM from_week) = 6);
