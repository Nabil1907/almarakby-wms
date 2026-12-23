-- Sprint 2: master data. Fuzzy Arabic search needs pg_trgm.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- CreateEnum
CREATE TYPE "import_type" AS ENUM ('ITEMS', 'CUSTOMERS', 'SUPPLIERS', 'WORKSHOPS');

-- CreateEnum
CREATE TYPE "import_status" AS ENUM ('VALIDATED', 'COMMITTED', 'FAILED');

-- AlterTable
ALTER TABLE "currencies" ADD COLUMN     "is_active" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "notes" TEXT,
ADD COLUMN     "search_text" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "factories" ADD COLUMN     "address_ar" TEXT,
ADD COLUMN     "phone" TEXT,
ADD COLUMN     "print_header_ar" TEXT;

-- AlterTable
ALTER TABLE "item_bases" ADD COLUMN     "search_text" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "items" ADD COLUMN     "search_text" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "suppliers" ADD COLUMN     "notes" TEXT,
ADD COLUMN     "phone" TEXT,
ADD COLUMN     "search_text" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "warehouses" ADD COLUMN     "search_text" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "workshops" ADD COLUMN     "notes" TEXT,
ADD COLUMN     "search_text" TEXT NOT NULL DEFAULT '';

-- CreateTable
CREATE TABLE "currency_rate_history" (
    "id" UUID NOT NULL,
    "currency_code" TEXT NOT NULL,
    "rate" DECIMAL(14,6) NOT NULL,
    "effective_from" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID,

    CONSTRAINT "currency_rate_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_jobs" (
    "id" UUID NOT NULL,
    "type" "import_type" NOT NULL,
    "file_name" TEXT NOT NULL,
    "status" "import_status" NOT NULL,
    "total_rows" INTEGER NOT NULL,
    "valid_rows" INTEGER NOT NULL,
    "errors" JSONB NOT NULL,
    "payload" JSONB NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "committed_at" TIMESTAMPTZ(6),

    CONSTRAINT "import_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "currency_rate_history_currency_code_effective_from_idx" ON "currency_rate_history"("currency_code", "effective_from");

-- CreateIndex
CREATE INDEX "currency_rate_history_created_by_id_idx" ON "currency_rate_history"("created_by_id");

-- CreateIndex
CREATE INDEX "import_jobs_created_by_id_idx" ON "import_jobs"("created_by_id");

-- CreateIndex
CREATE INDEX "import_jobs_type_created_at_idx" ON "import_jobs"("type", "created_at");

-- CreateIndex
CREATE INDEX "customers_search_trgm_idx" ON "customers" USING GIN ("search_text" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "item_bases_search_trgm_idx" ON "item_bases" USING GIN ("search_text" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "items_search_trgm_idx" ON "items" USING GIN ("search_text" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "suppliers_search_trgm_idx" ON "suppliers" USING GIN ("search_text" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "warehouses_search_trgm_idx" ON "warehouses" USING GIN ("search_text" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "workshops_search_trgm_idx" ON "workshops" USING GIN ("search_text" gin_trgm_ops);

-- AddForeignKey
ALTER TABLE "currency_rate_history" ADD CONSTRAINT "currency_rate_history_currency_code_fkey" FOREIGN KEY ("currency_code") REFERENCES "currencies"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "currency_rate_history" ADD CONSTRAINT "currency_rate_history_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Backfill search_text for rows that exist before this migration. The same normalisation lives in
-- common/arabic-search.ts (أ إ آ -> ا, ة -> ه, ى -> ي, no diacritics or tatweel, lower case).
UPDATE item_bases SET search_text = lower(regexp_replace(translate(name_ar || ' ' || code, 'أإآةى', 'اااهي'), '[\u064B-\u065F\u0670\u0640]', '', 'g'));
UPDATE items i SET search_text = lower(regexp_replace(translate(b.name_ar || ' ' || i.variant_name_ar || ' ' || i.code, 'أإآةى', 'اااهي'), '[\u064B-\u065F\u0670\u0640]', '', 'g')) FROM item_bases b WHERE b.id = i.base_id;
UPDATE customers SET search_text = lower(regexp_replace(translate(name_ar, 'أإآةى', 'اااهي'), '[\u064B-\u065F\u0670\u0640]', '', 'g'));
UPDATE suppliers SET search_text = lower(regexp_replace(translate(name_ar, 'أإآةى', 'اااهي'), '[\u064B-\u065F\u0670\u0640]', '', 'g'));
UPDATE workshops SET search_text = lower(regexp_replace(translate(name_ar, 'أإآةى', 'اااهي'), '[\u064B-\u065F\u0670\u0640]', '', 'g'));
UPDATE warehouses SET search_text = lower(regexp_replace(translate(name_ar || ' ' || code, 'أإآةى', 'اااهي'), '[\u064B-\u065F\u0670\u0640]', '', 'g'));

-- A rate history row for every currency that exists today, so the first change has a "before".
INSERT INTO currency_rate_history (id, currency_code, rate)
SELECT gen_random_uuid(), code, default_rate FROM currencies;
