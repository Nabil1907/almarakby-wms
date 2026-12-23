-- Sprint 1: auth, dynamic permissions, delegation.

ALTER TABLE "users" ADD COLUMN "must_change_password" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "sessions"
  ADD COLUMN "replaced_by_id" UUID,
  ADD COLUMN "revoked_reason" TEXT;
CREATE UNIQUE INDEX "sessions_replaced_by_id_key" ON "sessions"("replaced_by_id");
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_replaced_by_id_fkey"
  FOREIGN KEY ("replaced_by_id") REFERENCES "sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "roles" ADD COLUMN "is_active" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "delegations" (
  "id" UUID NOT NULL,
  "from_user_id" UUID NOT NULL,
  "to_user_id" UUID NOT NULL,
  "valid_from" TIMESTAMPTZ(6) NOT NULL,
  "valid_to" TIMESTAMPTZ(6) NOT NULL,
  "reason" TEXT NOT NULL,
  "created_by_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revoked_at" TIMESTAMPTZ(6),
  "revoked_by_id" UUID,
  CONSTRAINT "delegations_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "delegations_from_user_id_idx" ON "delegations"("from_user_id");
CREATE INDEX "delegations_to_user_id_idx" ON "delegations"("to_user_id");
CREATE INDEX "delegations_created_by_id_idx" ON "delegations"("created_by_id");
CREATE INDEX "delegations_revoked_by_id_idx" ON "delegations"("revoked_by_id");
CREATE INDEX "delegations_valid_from_valid_to_idx" ON "delegations"("valid_from", "valid_to");
ALTER TABLE "delegations" ADD CONSTRAINT "delegations_from_user_id_fkey" FOREIGN KEY ("from_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "delegations" ADD CONSTRAINT "delegations_to_user_id_fkey" FOREIGN KEY ("to_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "delegations" ADD CONSTRAINT "delegations_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "delegations" ADD CONSTRAINT "delegations_revoked_by_id_fkey" FOREIGN KEY ("revoked_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "delegations" ADD CONSTRAINT "delegations_valid_window" CHECK ("valid_to" > "valid_from");

ALTER TABLE "user_permission_overrides"
  ADD COLUMN "revoked_at" TIMESTAMPTZ(6),
  ADD COLUMN "revoked_by_id" UUID,
  ADD COLUMN "delegation_id" UUID;
CREATE INDEX "user_permission_overrides_revoked_by_id_idx" ON "user_permission_overrides"("revoked_by_id");
CREATE INDEX "user_permission_overrides_delegation_id_idx" ON "user_permission_overrides"("delegation_id");
ALTER TABLE "user_permission_overrides" ADD CONSTRAINT "user_permission_overrides_revoked_by_id_fkey" FOREIGN KEY ("revoked_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "user_permission_overrides" ADD CONSTRAINT "user_permission_overrides_delegation_id_fkey" FOREIGN KEY ("delegation_id") REFERENCES "delegations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
