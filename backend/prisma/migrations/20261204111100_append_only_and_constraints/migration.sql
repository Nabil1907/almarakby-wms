-- Hand-written migration: things Prisma cannot express.

-- 1. Append-only protection for the audit log and the stock ledger ------------------------
CREATE OR REPLACE FUNCTION forbid_update_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'table "%" is append-only: % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'integrity_constraint_violation';
END;
$$;

CREATE TRIGGER audit_log_append_only
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();

CREATE TRIGGER stock_movements_append_only
  BEFORE UPDATE OR DELETE ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();

-- TRUNCATE bypasses row triggers, so block it with a statement-level trigger.
CREATE TRIGGER audit_log_no_truncate
  BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_update_delete();

CREATE TRIGGER stock_movements_no_truncate
  BEFORE TRUNCATE ON stock_movements
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_update_delete();

-- 2. Unique keys that must treat NULL as equal --------------------------------------------
ALTER TABLE stock_balances
  ADD CONSTRAINT stock_balances_item_wh_owner_key
  UNIQUE NULLS NOT DISTINCT (item_id, warehouse_id, owner_customer_id);

ALTER TABLE user_roles
  ADD CONSTRAINT user_roles_user_role_scope_key
  UNIQUE NULLS NOT DISTINCT (user_id, role_id, scope_type, factory_id, warehouse_id);

ALTER TABLE item_min_levels
  ADD CONSTRAINT item_min_levels_item_wh_key
  UNIQUE NULLS NOT DISTINCT (item_id, warehouse_id);

-- 3. CHECK constraints --------------------------------------------------------------------
ALTER TABLE rolls
  ADD CONSTRAINT rolls_remaining_length_nonneg CHECK (remaining_length >= 0),
  ADD CONSTRAINT rolls_remaining_le_original CHECK (remaining_length <= original_length);

ALTER TABLE stock_balances
  ADD CONSTRAINT stock_balances_qty_nonneg CHECK (qty >= 0);

-- Scope columns must match the scope type.
ALTER TABLE user_roles
  ADD CONSTRAINT user_roles_scope_consistent CHECK (
    (scope_type = 'ALL'       AND factory_id IS NULL     AND warehouse_id IS NULL) OR
    (scope_type = 'FACTORY'   AND factory_id IS NOT NULL AND warehouse_id IS NULL) OR
    (scope_type = 'WAREHOUSE' AND warehouse_id IS NOT NULL)
  );
