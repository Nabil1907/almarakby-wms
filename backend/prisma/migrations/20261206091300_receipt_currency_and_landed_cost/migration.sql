-- A receipt priced in a foreign currency keeps the rate it was priced at. Earlier ones were all in EGP.
ALTER TABLE "receipt_prices" ADD COLUMN "exchange_rate" DECIMAL(14,6) NOT NULL DEFAULT 1;

-- What shipping and customs were, inside the total that is spread over the goods.
ALTER TABLE "landed_costs" ADD COLUMN "shipping_egp" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "landed_costs" ADD COLUMN "customs_egp" DECIMAL(14,2) NOT NULL DEFAULT 0;
