-- Which factory paid or was paid: an accountant works for one factory and sees only its accounts.
-- The table is new and empty wherever this runs.
ALTER TABLE "account_payments" ADD COLUMN "factory_id" UUID NOT NULL;
CREATE INDEX "account_payments_factory_id_idx" ON "account_payments"("factory_id");
ALTER TABLE "account_payments" ADD CONSTRAINT "account_payments_factory_id_fkey" FOREIGN KEY ("factory_id") REFERENCES "factories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
