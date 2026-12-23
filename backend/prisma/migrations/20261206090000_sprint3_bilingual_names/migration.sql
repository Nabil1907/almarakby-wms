-- Sprint 3 / Part A: every person and every master record has an Arabic AND an English name.
-- Three steps: (1) add the columns as nullable, (2) backfill (English names for seeded rows, an
-- "[AR] <arabic>" placeholder for any other required name, listed with RAISE NOTICE so an admin can fix
-- them), (3) set NOT NULL where the schema requires it. searchText is rebuilt with both names.

-- Step 1: columns
ALTER TABLE permissions ADD COLUMN name_en TEXT;
ALTER TABLE roles ADD COLUMN name_en TEXT;
ALTER TABLE factories ADD COLUMN name_en TEXT;
ALTER TABLE warehouses ADD COLUMN name_en TEXT;
ALTER TABLE locations ADD COLUMN name_en TEXT;
ALTER TABLE categories ADD COLUMN name_en TEXT;
ALTER TABLE units ADD COLUMN name_en TEXT;
ALTER TABLE item_bases ADD COLUMN name_en TEXT;
ALTER TABLE currencies ADD COLUMN name_en TEXT;
ALTER TABLE customers ADD COLUMN name_en TEXT;
ALTER TABLE suppliers ADD COLUMN name_en TEXT;
ALTER TABLE workshops ADD COLUMN name_en TEXT;
ALTER TABLE items ADD COLUMN variant_name_en TEXT;
ALTER TABLE users RENAME COLUMN full_name TO full_name_ar;
ALTER TABLE users ADD COLUMN full_name_en TEXT;
ALTER TABLE users ADD COLUMN preferred_language TEXT NOT NULL DEFAULT 'ar';
ALTER TABLE users ADD CONSTRAINT users_preferred_language_check CHECK (preferred_language IN ('ar','en'));

-- Step 2: backfill
UPDATE permissions t SET name_en = v.en FROM (VALUES
    ('stock.view', 'View stock'),
    ('rolls.view', 'View rolls'),
    ('rolls.mark_remnant', 'Mark a roll as remnant'),
    ('prices.view', 'View prices'),
    ('receipts.create', 'Create a receipt'),
    ('receipts.confirm', 'Confirm a receipt'),
    ('receipts.decide_shortage', 'Decide on receipt shortages'),
    ('receipts.price', 'Price a receipt'),
    ('receipts.pay', 'Record shipment payments'),
    ('receipts.landed_cost', 'Enter freight and customs costs'),
    ('sales.create', 'Create a sales order'),
    ('sales.cancel', 'Cancel a sales order'),
    ('sales.approve', 'Approve a sales order'),
    ('sales.deliver', 'Deliver goods'),
    ('gate.print', 'Print the gate pass'),
    ('transfers.create', 'Create a transfer'),
    ('transfers.approve', 'Approve transfers and issues to WIP'),
    ('transfers.send', 'Send a transfer'),
    ('transfers.receive', 'Receive a transfer'),
    ('transfers.decide_diff', 'Decide on transfer differences'),
    ('counts.create', 'Create a count'),
    ('counts.view_system_qty', 'See system quantity during a count'),
    ('counts.approve', 'Approve count differences'),
    ('outwork.dispatch', 'Send to outwork'),
    ('outwork.receive', 'Receive from outwork'),
    ('customer_materials.manage', 'Manage customer materials'),
    ('items.manage', 'Manage items'),
    ('items.edit_location', 'Edit item locations'),
    ('items.edit_min', 'Edit minimum levels'),
    ('parties.manage', 'Manage customers, suppliers and workshops'),
    ('warehouses.manage', 'Manage warehouses'),
    ('reports.view', 'View reports'),
    ('export.excel', 'Export to Excel'),
    ('users.manage', 'Manage users'),
    ('roles.manage', 'Manage roles'),
    ('permissions.grant', 'Grant and delegate permissions'),
    ('audit.view', 'View the audit log'),
    ('settings.manage', 'Manage settings')
) AS v(k, en) WHERE t.key = v.k;
UPDATE roles t SET name_en = v.en FROM (VALUES
    ('owner', 'Owner'),
    ('purchasing_sales', 'Purchasing and Sales'),
    ('warehouse_manager', 'Warehouse Manager'),
    ('storekeeper', 'Storekeeper'),
    ('accountant', 'Accountant')
) AS v(k, en) WHERE t.code = v.k;
UPDATE factories t SET name_en = v.en FROM (VALUES
    ('F1', 'Factory 1'),
    ('F2', 'Factory 2')
) AS v(k, en) WHERE t.code = v.k;
UPDATE warehouses t SET name_en = v.en FROM (VALUES
    ('FAB', 'Fabric Store'),
    ('ACC', 'Accessories Store'),
    ('WIP', 'Work in Progress'),
    ('FIN', 'Finished Goods'),
    ('SHW', 'Showroom'),
    ('CUS', 'Customer Materials')
) AS v(k, en) WHERE split_part(t.code, '-', 2) = v.k;
UPDATE locations SET name_en = CASE WHEN code ~ '^D-[0-9]+$' THEN 'Drawer ' || substr(code, 3) ELSE 'Shelf ' || code END WHERE code ~ '^[A-D]-[0-9]+$';
UPDATE categories t SET name_en = v.en FROM (VALUES
    ('FABRIC', 'Fabrics'),
    ('LINING', 'Linings'),
    ('BUTTON', 'Buttons'),
    ('THREAD', 'Threads'),
    ('ZIPPER', 'Zippers'),
    ('PADDING', 'Padding and Interlining'),
    ('PACKING', 'Packing'),
    ('FINISHED', 'Finished Goods')
) AS v(k, en) WHERE t.code = v.k;
UPDATE units t SET name_en = v.en FROM (VALUES
    ('M', 'Meter'),
    ('YD', 'Yard'),
    ('PC', 'Piece'),
    ('SPOOL', 'Spool'),
    ('PAIR', 'Pair'),
    ('GROSS', 'Gross'),
    ('CTN', 'Carton'),
    ('BUNDLE', 'Bundle'),
    ('TOP', 'Bolt')
) AS v(k, en) WHERE t.code = v.k;
UPDATE item_bases t SET name_en = v.en FROM (VALUES
    ('TW', 'Turkish Wool'),
    ('PV', 'Chinese Polyester Viscose'),
    ('LS', 'Chinese Satin Lining'),
    ('BH', 'Horn Jacket Button'),
    ('TH', 'Polyester Thread'),
    ('SC', 'Classic Suit')
) AS v(k, en) WHERE t.code = v.k;
UPDATE currencies t SET name_en = v.en FROM (VALUES
    ('USD', 'US Dollar'),
    ('CNY', 'Chinese Yuan'),
    ('TRY', 'Turkish Lira'),
    ('EGP', 'Egyptian Pound')
) AS v(k, en) WHERE t.code = v.k;
UPDATE items t SET variant_name_en = v.en FROM (VALUES
    ('TW-01', 'Navy'),
    ('TW-02', 'Charcoal Grey'),
    ('TW-03', 'Black'),
    ('PV-01', 'Navy'),
    ('PV-02', 'Grey'),
    ('PV-03', 'Black'),
    ('LS-01', 'Black'),
    ('LS-02', 'Navy'),
    ('LS-03', 'Grey'),
    ('BH-01', 'Brown'),
    ('BH-02', 'Black'),
    ('TH-01', 'Black'),
    ('TH-02', 'Navy'),
    ('TH-03', 'Grey'),
    ('SC-50', 'Size 50'),
    ('SC-52', 'Size 52')
) AS v(k, en) WHERE t.code = v.k;
UPDATE customers t SET name_en = v.en FROM (VALUES
    ('شركة النيل للملابس الجاهزة', 'Al Nil Ready-Made Garments Co.'),
    ('محلات الأمل للأزياء', 'Al Amal Fashion Stores'),
    ('شركة الدلتا للزي الموحد', 'Al Delta Uniforms Co.'),
    ('مؤسسة الفجر للتجارة', 'Al Fajr Trading Est.'),
    ('بوتيك الأناقة', 'Al Anaqa Boutique')
) AS v(k, en) WHERE t.name_ar = v.k;
UPDATE suppliers t SET name_en = v.en FROM (VALUES
    ('Bursa Wool (بورصة للصوف)', 'Bursa Wool'),
    ('Shaoxing Textile (شاوشينج للنسيج)', 'Shaoxing Textile'),
    ('Guangzhou Trims (جوانزو للإكسسوار)', 'Guangzhou Trims'),
    ('الشرق للخيوط والإكسسوار', 'Al Sharq Threads and Accessories')
) AS v(k, en) WHERE t.name_ar = v.k;
UPDATE workshops t SET name_en = v.en FROM (VALUES
    ('ورشة النور للتطريز', 'Al Nour Embroidery Workshop'),
    ('ورشة الأمانة للكي', 'Al Amana Pressing Workshop')
) AS v(k, en) WHERE t.name_ar = v.k;
UPDATE users t SET full_name_en = v.en FROM (VALUES
    ('owner', 'Hajj Ahmed El Markaby'),
    ('mohamed', 'Mohamed El Markaby'),
    ('gamal', 'Gamal'),
    ('sameh', 'Sameh'),
    ('keeper1', 'Storekeeper F1'),
    ('keeper2', 'Storekeeper F2'),
    ('acct', 'Accountant')
) AS v(k, en) WHERE t.username = v.k;
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT key AS k, name_ar AS ar FROM permissions WHERE name_en IS NULL LOOP
    RAISE NOTICE 'English name missing, placeholder used: permissions % (%)', r.k, r.ar;
  END LOOP;
  UPDATE permissions SET name_en = '[AR] ' || name_ar WHERE name_en IS NULL;
  FOR r IN SELECT code AS k, name_ar AS ar FROM roles WHERE name_en IS NULL LOOP
    RAISE NOTICE 'English name missing, placeholder used: roles % (%)', r.k, r.ar;
  END LOOP;
  UPDATE roles SET name_en = '[AR] ' || name_ar WHERE name_en IS NULL;
  FOR r IN SELECT code AS k, name_ar AS ar FROM factories WHERE name_en IS NULL LOOP
    RAISE NOTICE 'English name missing, placeholder used: factories % (%)', r.k, r.ar;
  END LOOP;
  UPDATE factories SET name_en = '[AR] ' || name_ar WHERE name_en IS NULL;
  FOR r IN SELECT code AS k, name_ar AS ar FROM warehouses WHERE name_en IS NULL LOOP
    RAISE NOTICE 'English name missing, placeholder used: warehouses % (%)', r.k, r.ar;
  END LOOP;
  UPDATE warehouses SET name_en = '[AR] ' || name_ar WHERE name_en IS NULL;
  FOR r IN SELECT code AS k, name_ar AS ar FROM locations WHERE name_en IS NULL LOOP
    RAISE NOTICE 'English name missing, placeholder used: locations % (%)', r.k, r.ar;
  END LOOP;
  UPDATE locations SET name_en = '[AR] ' || name_ar WHERE name_en IS NULL;
  FOR r IN SELECT code AS k, name_ar AS ar FROM categories WHERE name_en IS NULL LOOP
    RAISE NOTICE 'English name missing, placeholder used: categories % (%)', r.k, r.ar;
  END LOOP;
  UPDATE categories SET name_en = '[AR] ' || name_ar WHERE name_en IS NULL;
  FOR r IN SELECT code AS k, name_ar AS ar FROM units WHERE name_en IS NULL LOOP
    RAISE NOTICE 'English name missing, placeholder used: units % (%)', r.k, r.ar;
  END LOOP;
  UPDATE units SET name_en = '[AR] ' || name_ar WHERE name_en IS NULL;
  FOR r IN SELECT code AS k, name_ar AS ar FROM item_bases WHERE name_en IS NULL LOOP
    RAISE NOTICE 'English name missing, placeholder used: item_bases % (%)', r.k, r.ar;
  END LOOP;
  UPDATE item_bases SET name_en = '[AR] ' || name_ar WHERE name_en IS NULL;
  FOR r IN SELECT code AS k, name_ar AS ar FROM currencies WHERE name_en IS NULL LOOP
    RAISE NOTICE 'English name missing, placeholder used: currencies % (%)', r.k, r.ar;
  END LOOP;
  UPDATE currencies SET name_en = '[AR] ' || name_ar WHERE name_en IS NULL;
  FOR r IN SELECT code AS k, variant_name_ar AS ar FROM items WHERE variant_name_en IS NULL LOOP
    RAISE NOTICE 'English name missing, placeholder used: items % (%)', r.k, r.ar;
  END LOOP;
  UPDATE items SET variant_name_en = '[AR] ' || variant_name_ar WHERE variant_name_en IS NULL;
  FOR r IN SELECT username AS k, full_name_ar AS ar FROM users WHERE full_name_en IS NULL LOOP
    RAISE NOTICE 'English name missing, placeholder used: users % (%)', r.k, r.ar;
  END LOOP;
  UPDATE users SET full_name_en = '[AR] ' || full_name_ar WHERE full_name_en IS NULL;
END $$;

-- searchText: Arabic part normalised, English part lower-cased (see common/arabic-search.ts).
UPDATE item_bases SET search_text = lower(regexp_replace(translate(name_ar || ' ' || code, 'أإآةى', 'اااهي'), '[\u064B-\u065F\u0670\u0640]', '', 'g')) || ' ' || lower(name_en);
UPDATE items i SET search_text = lower(regexp_replace(translate(b.name_ar || ' ' || i.variant_name_ar || ' ' || i.code, 'أإآةى', 'اااهي'), '[\u064B-\u065F\u0670\u0640]', '', 'g')) || ' ' || lower(b.name_en || ' ' || i.variant_name_en)
  FROM item_bases b WHERE b.id = i.base_id;
UPDATE customers SET search_text = lower(regexp_replace(translate(name_ar, 'أإآةى', 'اااهي'), '[\u064B-\u065F\u0670\u0640]', '', 'g')) || ' ' || lower(coalesce(name_en, ''));
UPDATE suppliers SET search_text = lower(regexp_replace(translate(name_ar, 'أإآةى', 'اااهي'), '[\u064B-\u065F\u0670\u0640]', '', 'g')) || ' ' || lower(coalesce(name_en, ''));
UPDATE workshops SET search_text = lower(regexp_replace(translate(name_ar, 'أإآةى', 'اااهي'), '[\u064B-\u065F\u0670\u0640]', '', 'g')) || ' ' || lower(coalesce(name_en, ''));
UPDATE warehouses SET search_text = lower(regexp_replace(translate(name_ar || ' ' || code, 'أإآةى', 'اااهي'), '[\u064B-\u065F\u0670\u0640]', '', 'g')) || ' ' || lower(name_en);

-- Step 3: NOT NULL where the schema requires it (customers, suppliers and workshops stay optional)
ALTER TABLE permissions ALTER COLUMN name_en SET NOT NULL;
ALTER TABLE roles ALTER COLUMN name_en SET NOT NULL;
ALTER TABLE factories ALTER COLUMN name_en SET NOT NULL;
ALTER TABLE warehouses ALTER COLUMN name_en SET NOT NULL;
ALTER TABLE locations ALTER COLUMN name_en SET NOT NULL;
ALTER TABLE categories ALTER COLUMN name_en SET NOT NULL;
ALTER TABLE units ALTER COLUMN name_en SET NOT NULL;
ALTER TABLE item_bases ALTER COLUMN name_en SET NOT NULL;
ALTER TABLE currencies ALTER COLUMN name_en SET NOT NULL;
ALTER TABLE items ALTER COLUMN variant_name_en SET NOT NULL;
ALTER TABLE users ALTER COLUMN full_name_en SET NOT NULL;
