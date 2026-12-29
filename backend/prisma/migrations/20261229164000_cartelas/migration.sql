-- A supplier's swatch card as it came off the truck, and the item it stands for.
CREATE TABLE "cartelas" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "item_id" UUID NOT NULL,
    "is_waiting" BOOLEAN NOT NULL DEFAULT true,
    "photo_id" UUID,
    "print" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL,

    CONSTRAINT "cartelas_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "cartelas_key_key" ON "cartelas"("key");
CREATE UNIQUE INDEX "cartelas_photo_id_key" ON "cartelas"("photo_id");
CREATE INDEX "cartelas_item_id_idx" ON "cartelas"("item_id");

ALTER TABLE "cartelas" ADD CONSTRAINT "cartelas_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cartelas" ADD CONSTRAINT "cartelas_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
