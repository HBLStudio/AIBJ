-- Public business identifiers are separate from internal UUIDs and Feishu IDs.
-- AFTER INSERT avoids consuming numbers on INSERT ... ON CONFLICT updates.
CREATE TABLE business_record_id_counters (
  module text NOT NULL CHECK (module IN ('quotation', 'production', 'labor', 'contract')),
  business_date date NOT NULL,
  last_value integer NOT NULL CHECK (last_value BETWEEN 1 AND 9999),
  PRIMARY KEY (module, business_date)
);

CREATE TABLE business_record_ids (
  module text NOT NULL CHECK (module IN ('quotation', 'production', 'labor', 'contract')),
  record_id uuid NOT NULL,
  business_date date NOT NULL,
  serial integer NOT NULL CHECK (serial BETWEEN 1 AND 9999),
  business_id text NOT NULL UNIQUE,
  PRIMARY KEY (module, record_id),
  UNIQUE (module, business_date, serial),
  CHECK (business_id = (CASE module WHEN 'quotation' THEN 'BJ' WHEN 'production' THEN 'SC' WHEN 'labor' THEN 'GF' WHEN 'contract' THEN 'HT' END)
    || to_char(business_date, 'YYYYMMDD') || lpad(serial::text, 4, '0'))
);

CREATE FUNCTION assign_business_record_id() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  record_module text := TG_ARGV[0];
  record_date date := (NEW.created_at AT TIME ZONE 'Asia/Shanghai')::date;
  next_serial integer;
BEGIN
  IF EXISTS (SELECT 1 FROM business_record_ids WHERE module = record_module AND record_id = NEW.id) THEN
    RETURN NEW;
  END IF;
  INSERT INTO business_record_id_counters (module, business_date, last_value)
    VALUES (record_module, record_date, 1)
    ON CONFLICT (module, business_date) DO UPDATE
      SET last_value = business_record_id_counters.last_value + 1
      WHERE business_record_id_counters.last_value < 9999
    RETURNING last_value INTO next_serial;
  IF next_serial IS NULL THEN
    RAISE EXCEPTION 'business_record_id_daily_limit_exceeded' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO business_record_ids (module, record_id, business_date, serial, business_id)
    VALUES (record_module, NEW.id, record_date, next_serial,
      (CASE record_module WHEN 'quotation' THEN 'BJ' WHEN 'production' THEN 'SC' WHEN 'labor' THEN 'GF' WHEN 'contract' THEN 'HT' END)
      || to_char(record_date, 'YYYYMMDD') || lpad(next_serial::text, 4, '0'));
  RETURN NEW;
END;
$$;

-- These locks serialize concurrent inserts with the historical snapshot.
CREATE TRIGGER quotes_assign_business_id AFTER INSERT ON quotes FOR EACH ROW EXECUTE FUNCTION assign_business_record_id('quotation');
CREATE TRIGGER production_orders_assign_business_id AFTER INSERT ON production_orders FOR EACH ROW EXECUTE FUNCTION assign_business_record_id('production');
CREATE TRIGGER labor_fee_confirmations_assign_business_id AFTER INSERT ON labor_fee_confirmations FOR EACH ROW EXECUTE FUNCTION assign_business_record_id('labor');
CREATE TRIGGER supplier_contracts_assign_business_id AFTER INSERT ON supplier_contracts FOR EACH ROW EXECUTE FUNCTION assign_business_record_id('contract');

-- Include soft-deleted history; IDs are permanent and never recycled.
DO $$
DECLARE
  entry record;
BEGIN
  FOR entry IN SELECT * FROM (VALUES
    ('quotation', 'quotes'), ('production', 'production_orders'),
    ('labor', 'labor_fee_confirmations'), ('contract', 'supplier_contracts')
  ) AS sources(module, table_name) LOOP
    EXECUTE format(
      'INSERT INTO business_record_ids (module, record_id, business_date, serial, business_id)
       SELECT $1, id, business_date, serial,
         $2 || to_char(business_date, ''YYYYMMDD'') || lpad(serial::text, 4, ''0'')
       FROM (SELECT id, (created_at AT TIME ZONE ''Asia/Shanghai'')::date AS business_date,
         row_number() OVER (PARTITION BY (created_at AT TIME ZONE ''Asia/Shanghai'')::date ORDER BY created_at, id)::integer AS serial
         FROM %I) numbered', entry.table_name
    ) USING entry.module, CASE entry.module WHEN 'quotation' THEN 'BJ' WHEN 'production' THEN 'SC' WHEN 'labor' THEN 'GF' WHEN 'contract' THEN 'HT' END;
  END LOOP;
END;
$$;

INSERT INTO business_record_id_counters (module, business_date, last_value)
  SELECT module, business_date, max(serial) FROM business_record_ids GROUP BY module, business_date;

CREATE FUNCTION immutable_business_record_id() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'business_record_id_immutable' USING ERRCODE = 'P0001';
END;
$$;
CREATE TRIGGER business_record_ids_immutable BEFORE UPDATE OR DELETE ON business_record_ids
  FOR EACH ROW EXECUTE FUNCTION immutable_business_record_id();
