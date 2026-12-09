CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

CREATE TABLE IF NOT EXISTS shops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), legal_name text NOT NULL,
  address text NOT NULL, gstin varchar(15), state_code varchar(2), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email citext UNIQUE NOT NULL,
  password_hash text NOT NULL, name text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS memberships (
  shop_id uuid REFERENCES shops(id) ON DELETE CASCADE, user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner','cashier')), PRIMARY KEY (shop_id,user_id)
);
CREATE TABLE IF NOT EXISTS devices (
  id uuid PRIMARY KEY, shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  prefix varchar(6) NOT NULL CHECK (prefix ~ '^[A-Z0-9]{6}$'), label text NOT NULL DEFAULT 'Till',
  last_seen_at timestamptz, revoked_at timestamptz, UNIQUE(shop_id,prefix)
);
CREATE TABLE IF NOT EXISTS refresh_sessions (
  id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE, device_id uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  token_hash text NOT NULL, expires_at timestamptz NOT NULL, revoked_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS products (
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE, id uuid NOT NULL, name text NOT NULL,
  barcode text, hsn text, unit text NOT NULL DEFAULT 'NOS', gst_bps integer NOT NULL CHECK(gst_bps BETWEEN 0 AND 10000),
  sale_paise bigint NOT NULL CHECK(sale_paise >= 0), purchase_paise bigint, category_id uuid,
  low_stock_qty integer NOT NULL DEFAULT 5, version integer NOT NULL DEFAULT 1, archived_at timestamptz,
  PRIMARY KEY(shop_id,id), UNIQUE(shop_id,barcode)
);
CREATE TABLE IF NOT EXISTS categories (
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE, id uuid NOT NULL, name text NOT NULL,
  version integer NOT NULL DEFAULT 1, PRIMARY KEY(shop_id,id), UNIQUE(shop_id,name)
);
CREATE TABLE IF NOT EXISTS customers (
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE, id uuid NOT NULL, name text NOT NULL,
  phone varchar(10), address text, gstin varchar(15), version integer NOT NULL DEFAULT 1,
  PRIMARY KEY(shop_id,id), UNIQUE(shop_id,phone)
);
CREATE TABLE IF NOT EXISTS suppliers (
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE, id uuid NOT NULL, name text NOT NULL,
  phone text, address text, version integer NOT NULL DEFAULT 1, PRIMARY KEY(shop_id,id)
);
CREATE TABLE IF NOT EXISTS batches (
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE, id uuid NOT NULL, product_id uuid NOT NULL,
  lot text, expires_on date, unit_cost_paise bigint, purchase_id uuid, created_at timestamptz NOT NULL,
  PRIMARY KEY(shop_id,id), FOREIGN KEY(shop_id,product_id) REFERENCES products(shop_id,id)
);
CREATE TABLE IF NOT EXISTS bills (
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE, id uuid NOT NULL, device_id uuid NOT NULL,
  invoice_number text NOT NULL, issued_at timestamptz NOT NULL, cashier_id uuid NOT NULL,
  payment_mode text NOT NULL CHECK(payment_mode IN ('cash','upi','credit')), customer_id uuid,
  snapshot jsonb NOT NULL, discount_paise bigint NOT NULL, taxable_paise bigint NOT NULL,
  cgst_paise bigint NOT NULL, sgst_paise bigint NOT NULL, total_paise bigint NOT NULL,
  PRIMARY KEY(shop_id,id), UNIQUE(shop_id,invoice_number)
);
CREATE TABLE IF NOT EXISTS stock_movements (
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE, id uuid NOT NULL, product_id uuid NOT NULL,
  batch_id uuid, kind text NOT NULL CHECK(kind IN ('sale','purchase','adjustment','return','void')),
  delta_qty integer NOT NULL CHECK(delta_qty <> 0), unit_cost_paise bigint, reference_id uuid NOT NULL,
  reason text, created_at timestamptz NOT NULL, PRIMARY KEY(shop_id,id)
);
CREATE TABLE IF NOT EXISTS purchases (
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE, id uuid NOT NULL, supplier_id uuid NOT NULL,
  invoice_ref text NOT NULL, invoice_date date NOT NULL, total_paise bigint NOT NULL, snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL, PRIMARY KEY(shop_id,id), UNIQUE(shop_id,supplier_id,invoice_ref)
);
CREATE TABLE IF NOT EXISTS ledger_entries (
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE, id uuid NOT NULL, customer_id uuid NOT NULL,
  kind text NOT NULL CHECK(kind IN ('credit_sale','payment','adjustment')), delta_paise bigint NOT NULL CHECK(delta_paise <> 0),
  reference_id uuid NOT NULL, note text, created_at timestamptz NOT NULL, PRIMARY KEY(shop_id,id)
);
CREATE TABLE IF NOT EXISTS sync_heads (shop_id uuid PRIMARY KEY REFERENCES shops(id) ON DELETE CASCADE, revision bigint NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sync_operations (
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE, id uuid NOT NULL, device_id uuid NOT NULL,
  kind text NOT NULL, payload_hash text NOT NULL, revision bigint NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(shop_id,id)
);
CREATE TABLE IF NOT EXISTS shop_changes (
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE, revision bigint NOT NULL,
  operation_id uuid NOT NULL, kind text NOT NULL, payload jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(shop_id,revision)
);
CREATE INDEX IF NOT EXISTS movement_product_idx ON stock_movements(shop_id,product_id);
CREATE INDEX IF NOT EXISTS change_pull_idx ON shop_changes(shop_id,revision);
