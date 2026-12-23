-- Money paid to suppliers and received from customers. A row is never changed, only cancelled with a reason.
CREATE TABLE "account_payments" (
    "id" UUID NOT NULL,
    "supplier_id" UUID,
    "customer_id" UUID,
    "kind" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "currency_code" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "exchange_rate" DECIMAL(14,6) NOT NULL DEFAULT 1,
    "paid_on" DATE NOT NULL,
    "reference" TEXT,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by_id" UUID,
    "cancel_reason" TEXT,

    CONSTRAINT "account_payments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "account_payments_one_party" CHECK (num_nonnulls("supplier_id", "customer_id") = 1),
    CONSTRAINT "account_payments_amount_positive" CHECK ("amount" > 0 AND "exchange_rate" > 0),
    CONSTRAINT "account_payments_kind" CHECK ("kind" IN ('PAYMENT', 'REFUND'))
);

CREATE INDEX "account_payments_supplier_id_paid_on_idx" ON "account_payments"("supplier_id", "paid_on");
CREATE INDEX "account_payments_customer_id_paid_on_idx" ON "account_payments"("customer_id", "paid_on");
CREATE INDEX "account_payments_currency_code_idx" ON "account_payments"("currency_code");
CREATE INDEX "account_payments_created_by_id_idx" ON "account_payments"("created_by_id");
CREATE INDEX "account_payments_cancelled_by_id_idx" ON "account_payments"("cancelled_by_id");

ALTER TABLE "account_payments" ADD CONSTRAINT "account_payments_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "account_payments" ADD CONSTRAINT "account_payments_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "account_payments" ADD CONSTRAINT "account_payments_currency_code_fkey" FOREIGN KEY ("currency_code") REFERENCES "currencies"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "account_payments" ADD CONSTRAINT "account_payments_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "account_payments" ADD CONSTRAINT "account_payments_cancelled_by_id_fkey" FOREIGN KEY ("cancelled_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
