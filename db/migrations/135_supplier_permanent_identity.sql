-- A supplier identity is permanent; a roster row and a display name are not legal-entity evidence.
-- Never consolidate duplicate names, including identical purchasers or soft-deleted rows.
CREATE TABLE supplier_identities (
  identity_number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  supplier_code text GENERATED ALWAYS AS
    ('SUP-' || lpad(identity_number::text, greatest(5, length(identity_number::text)), '0')) STORED PRIMARY KEY,
  source_roster_id uuid NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE supplier_name_history (
  supplier_code text NOT NULL REFERENCES supplier_identities(supplier_code),
  name text NOT NULL CHECK (name <> '' AND name = btrim(name)),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (supplier_code, name)
);
CREATE INDEX supplier_name_history_name_idx ON supplier_name_history(name, supplier_code);
CREATE FUNCTION aibj_supplier_identity_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'supplier_identity_history_immutable' USING ERRCODE = 'P0001';
END;
$$;
CREATE TRIGGER supplier_identities_immutable BEFORE UPDATE OR DELETE ON supplier_identities
  FOR EACH ROW EXECUTE FUNCTION aibj_supplier_identity_immutable();
CREATE TRIGGER supplier_identities_no_truncate BEFORE TRUNCATE ON supplier_identities
  FOR EACH STATEMENT EXECUTE FUNCTION aibj_supplier_identity_immutable();
CREATE TRIGGER supplier_names_immutable BEFORE UPDATE OR DELETE ON supplier_name_history
  FOR EACH ROW EXECUTE FUNCTION aibj_supplier_identity_immutable();
CREATE TRIGGER supplier_names_no_truncate BEFORE TRUNCATE ON supplier_name_history
  FOR EACH STATEMENT EXECUTE FUNCTION aibj_supplier_identity_immutable();

ALTER TABLE reference_records ADD COLUMN supplier_code text UNIQUE REFERENCES supplier_identities(supplier_code);
ALTER TABLE reference_records ADD CONSTRAINT reference_supplier_category CHECK
  (supplier_code IS NULL OR category = '供应商花名册');
ALTER TABLE production_orders ADD COLUMN supplier_code text REFERENCES supplier_identities(supplier_code);
ALTER TABLE production_quotes ADD COLUMN supplier_code text REFERENCES supplier_identities(supplier_code);
ALTER TABLE supplier_contracts ADD COLUMN supplier_code text REFERENCES supplier_identities(supplier_code);
CREATE INDEX production_orders_supplier_code_idx ON production_orders(supplier_code) WHERE supplier_code IS NOT NULL;
CREATE INDEX production_quotes_supplier_code_idx ON production_quotes(supplier_code) WHERE supplier_code IS NOT NULL;
CREATE INDEX supplier_contracts_supplier_code_idx ON supplier_contracts(supplier_code) WHERE supplier_code IS NOT NULL;

CREATE FUNCTION aibj_supplier_code_for_name(supplier text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT min(supplier_code) FROM supplier_name_history WHERE name = nullif(btrim(supplier), '')
  HAVING count(DISTINCT supplier_code) = 1
$$;
CREATE FUNCTION aibj_supplier_current_name(code text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT coalesce(nullif(btrim(r.payload #>> '{fields,供应商名称}'), ''),
    (SELECT name FROM supplier_name_history h WHERE h.supplier_code = i.supplier_code
      ORDER BY recorded_at DESC, name LIMIT 1))
  FROM supplier_identities i LEFT JOIN reference_records r ON r.id = i.source_roster_id
    AND r.category = '供应商花名册' WHERE i.supplier_code = code
$$;

CREATE FUNCTION aibj_assign_roster_supplier_identity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE code text; supplier text; existing_roster boolean;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.supplier_code IS NOT NULL THEN
    IF NEW.supplier_code IS DISTINCT FROM OLD.supplier_code OR NEW.id IS DISTINCT FROM OLD.id
      OR NEW.category IS DISTINCT FROM OLD.category THEN
      RAISE EXCEPTION 'supplier_roster_identity_immutable' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF NEW.category <> '供应商花名册' THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' AND EXISTS(SELECT 1 FROM supplier_identities WHERE source_roster_id = NEW.id) THEN
    SELECT EXISTS(SELECT 1 FROM reference_records WHERE id = NEW.id FOR KEY SHARE) INTO existing_roster;
    IF NOT existing_roster THEN
      RAISE EXCEPTION 'supplier_roster_identity_retired' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  SELECT supplier_code INTO code FROM supplier_identities WHERE source_roster_id = NEW.id;
  IF code IS NULL THEN
    INSERT INTO supplier_identities(source_roster_id) VALUES (NEW.id)
      ON CONFLICT (source_roster_id) DO NOTHING;
    SELECT supplier_code INTO STRICT code FROM supplier_identities WHERE source_roster_id = NEW.id;
  END IF;
  IF NEW.supplier_code IS NOT NULL AND NEW.supplier_code <> code THEN
    RAISE EXCEPTION 'supplier_roster_identity_mismatch' USING ERRCODE = 'P0001';
  END IF;
  IF coalesce(NEW.payload->'fields', '{}'::jsonb) ? '供应商唯一编号' AND
    NEW.payload #>> '{fields,供应商唯一编号}' IS DISTINCT FROM code THEN
    RAISE EXCEPTION 'supplier_roster_identity_mirror_immutable' USING ERRCODE = 'P0001';
  END IF;
  NEW.supplier_code := code;
  NEW.payload := NEW.payload || jsonb_build_object('fields',
    CASE WHEN jsonb_typeof(NEW.payload->'fields') = 'object' THEN NEW.payload->'fields' ELSE '{}'::jsonb END
    || jsonb_build_object('供应商唯一编号', code));
  supplier := nullif(btrim(NEW.payload #>> '{fields,供应商名称}'), '');
  IF supplier IS NOT NULL THEN
    INSERT INTO supplier_name_history(supplier_code, name) VALUES(code, supplier) ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER aa_supplier_roster_identity BEFORE INSERT OR UPDATE ON reference_records
  FOR EACH ROW EXECUTE FUNCTION aibj_assign_roster_supplier_identity();

-- Only fill the new column. No payload/version/timestamp/purchaser changes or roster propagation.
DO $$
DECLARE roster_id uuid;
BEGIN
  FOR roster_id IN SELECT id FROM reference_records WHERE category = '供应商花名册'
    ORDER BY created_at, id LOOP
    UPDATE reference_records SET supplier_code = NULL WHERE id = roster_id;
  END LOOP;
END;
$$;

CREATE FUNCTION aibj_supplier_link_only(old_value jsonb, new_value jsonb) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT coalesce(old_value->>'supplier_code' IS NULL AND new_value->>'supplier_code' IS NOT NULL
    AND (old_value - 'supplier_code') = (new_value - 'supplier_code')
    AND aibj_supplier_code_for_name(coalesce(new_value->>'supplier_name', new_value #>> '{payload,supplier}'))
      = new_value->>'supplier_code', false)
$$;

-- Preserve installed protections verbatim, adding a narrow metadata-only early return.
-- No session flag or final NEW:=OLD restoration can suppress real ownership/source edits.
-- BEFORE and AFTER rules must both skip the exact same null->proven-unambiguous-code bookkeeping.
DO $$
DECLARE function_name text; body text; guard text;
BEGIN
  FOREACH function_name IN ARRAY ARRAY['aibj_trusted_regular_creation', 'aibj_preserve_test_record',
    'aibj_inherit_sample_test_record', 'aibj_propagate_test_record', 'aibj_propagate_sample_test_record',
    'aibj_propagate_labor_order_source_test', 'aibj_preserve_contract_workspace_deletion'] LOOP
    SELECT prosrc INTO STRICT body FROM pg_proc WHERE oid = (function_name || '()')::regprocedure;
    guard := E'BEGIN\n  IF TG_OP = ''UPDATE'' AND aibj_supplier_link_only(to_jsonb(OLD), to_jsonb(NEW)) THEN RETURN NEW; END IF;';
    body := regexp_replace(body, '\mBEGIN\M', guard, 'i');
    EXECUTE format('CREATE OR REPLACE FUNCTION %I() RETURNS trigger LANGUAGE plpgsql AS %L', function_name, body);
  END LOOP;
END;
$$;
-- Replace the three timestamp triggers with one equivalent wrapper for these business tables.
CREATE FUNCTION aibj_supplier_business_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT aibj_supplier_link_only(to_jsonb(OLD), to_jsonb(NEW)) THEN NEW.updated_at := now(); END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER production_orders_set_updated_at ON production_orders;
DROP TRIGGER production_quotes_set_updated_at ON production_quotes;
DROP TRIGGER supplier_contracts_set_updated_at ON supplier_contracts;
CREATE TRIGGER production_orders_set_updated_at BEFORE UPDATE ON production_orders
  FOR EACH ROW EXECUTE FUNCTION aibj_supplier_business_updated_at();
CREATE TRIGGER production_quotes_set_updated_at BEFORE UPDATE ON production_quotes
  FOR EACH ROW EXECUTE FUNCTION aibj_supplier_business_updated_at();
CREATE TRIGGER supplier_contracts_set_updated_at BEFORE UPDATE ON supplier_contracts
  FOR EACH ROW EXECUTE FUNCTION aibj_supplier_business_updated_at();

CREATE FUNCTION aibj_supplier_code_from_sources(row_value jsonb, table_name text) RETURNS text
LANGUAGE sql STABLE AS $$
  WITH sources AS (
    SELECT po.supplier_code FROM production_orders po WHERE
      (table_name = 'production_quotes' AND (po.id::text = row_value->>'production_order_id'
        OR po.feishu_record_id = nullif(row_value->>'production_record_id', '')))
      OR (table_name = 'production_orders' AND po.id::text = row_value->>'source_production_order_id')
    UNION ALL
    SELECT pq.supplier_code FROM production_quotes pq WHERE
      (table_name = 'supplier_contracts' AND pq.id::text = row_value->>'production_quote_id')
      OR (table_name IN ('production_quotes', 'production_orders')
        AND pq.id::text = row_value->>'source_production_quote_id')
  )
  SELECT min(supplier_code) FROM sources WHERE supplier_code IS NOT NULL
    HAVING count(DISTINCT supplier_code) = 1
$$;

CREATE FUNCTION aibj_apply_business_supplier_identity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE supplier text; old_supplier text; code text; explicit_code boolean; current_name text; parent_code text;
BEGIN
  IF TG_TABLE_NAME = 'production_orders' THEN supplier := NEW.payload->>'supplier';
  ELSE supplier := NEW.supplier_name; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF TG_TABLE_NAME = 'production_orders' THEN old_supplier := OLD.payload->>'supplier';
    ELSE old_supplier := OLD.supplier_name; END IF;
    explicit_code := NEW.supplier_code IS DISTINCT FROM OLD.supplier_code;
    -- Legacy name edits choose a new supplier rather than silently retaining an old link.
    IF NOT explicit_code AND supplier IS DISTINCT FROM old_supplier THEN
      IF NEW.supplier_code IS NULL OR NOT EXISTS (SELECT 1 FROM supplier_name_history
        WHERE supplier_code = NEW.supplier_code AND name = nullif(btrim(supplier), '')) THEN
        NEW.supplier_code := aibj_supplier_code_for_name(supplier);
      END IF;
    END IF;
  ELSE
    explicit_code := NEW.supplier_code IS NOT NULL;
    IF NOT explicit_code THEN
      code := aibj_supplier_code_from_sources(to_jsonb(NEW), TG_TABLE_NAME);
      IF code IS NOT NULL AND EXISTS(SELECT 1 FROM supplier_name_history
        WHERE supplier_code = code AND name = nullif(btrim(supplier), '')) THEN NEW.supplier_code := code; END IF;
    END IF;
  END IF;
  IF NEW.supplier_code IS NULL THEN
    -- A legacy payload=payload roster refresh is a real purchaser refresh, not
    -- implicit link bookkeeping. Resolve unchanged names only on insert or an
    -- explicitly changed code; migration assigns its proven code explicitly.
    IF NOT (TG_OP = 'UPDATE' AND NOT explicit_code AND supplier IS NOT DISTINCT FROM old_supplier) THEN
      NEW.supplier_code := aibj_supplier_code_for_name(supplier);
    END IF;
  ELSE
    SELECT supplier_code INTO code FROM supplier_identities WHERE supplier_code = NEW.supplier_code;
    IF code IS NULL THEN RAISE EXCEPTION 'supplier_identity_unknown' USING ERRCODE = '23503'; END IF;
    IF NOT EXISTS(SELECT 1 FROM supplier_name_history WHERE supplier_code = code AND name = nullif(btrim(supplier), '')) THEN
      -- A code-only explicit switch adopts the selected identity's current display name.
      IF explicit_code AND (TG_OP = 'INSERT' AND nullif(btrim(supplier), '') IS NULL
        OR TG_OP = 'UPDATE' AND supplier IS NOT DISTINCT FROM old_supplier) THEN
        current_name := aibj_supplier_current_name(code);
        IF current_name IS NULL THEN RAISE EXCEPTION 'supplier_identity_name_required' USING ERRCODE = 'P0001'; END IF;
        IF TG_TABLE_NAME = 'production_orders' THEN
          NEW.payload := jsonb_set(NEW.payload, '{supplier}', to_jsonb(current_name));
        ELSE NEW.supplier_name := current_name;
        END IF;
      ELSE RAISE EXCEPTION 'supplier_identity_name_mismatch' USING ERRCODE = 'P0001';
      END IF;
    END IF;
  END IF;
  IF TG_TABLE_NAME = 'supplier_contracts' THEN
    IF NEW.production_quote_id IS NOT NULL THEN
      SELECT supplier_code INTO parent_code FROM production_quotes WHERE id = NEW.production_quote_id;
      IF FOUND THEN
        IF parent_code IS NULL THEN
          IF NEW.supplier_code IS NOT NULL THEN RAISE EXCEPTION 'supplier_contract_parent_identity_unresolved' USING ERRCODE = 'P0001'; END IF;
        ELSIF NEW.supplier_code IS DISTINCT FROM parent_code THEN
          IF explicit_code THEN RAISE EXCEPTION 'supplier_contract_identity_mismatch' USING ERRCODE = 'P0001'; END IF;
          IF EXISTS(SELECT 1 FROM supplier_name_history WHERE supplier_code = parent_code AND name = nullif(btrim(supplier), '')) THEN
            NEW.supplier_code := parent_code;
          ELSE RAISE EXCEPTION 'supplier_contract_identity_mismatch' USING ERRCODE = 'P0001';
          END IF;
        END IF;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER aa_business_supplier_identity BEFORE INSERT OR UPDATE ON production_orders
  FOR EACH ROW EXECUTE FUNCTION aibj_apply_business_supplier_identity();
CREATE TRIGGER aa_business_supplier_identity BEFORE INSERT OR UPDATE ON production_quotes
  FOR EACH ROW EXECUTE FUNCTION aibj_apply_business_supplier_identity();
CREATE TRIGGER aa_business_supplier_identity BEFORE INSERT OR UPDATE ON supplier_contracts
  FOR EACH ROW EXECUTE FUNCTION aibj_apply_business_supplier_identity();

-- Exact identity selection overrides ambiguous display-name purchaser matching.
-- Keep the installed metadata/test guard and business-field behavior.
DO $$
DECLARE body text;
BEGIN
  SELECT prosrc INTO STRICT body FROM pg_proc WHERE oid = 'apply_supplier_roster_purchaser()'::regprocedure;
  body := regexp_replace(body, '\mBEGIN\M', E'BEGIN\n  IF TG_OP = ''UPDATE'' AND aibj_supplier_link_only(to_jsonb(OLD), to_jsonb(NEW)) THEN RETURN NEW; END IF;', 'i');
  body := replace(body, '  SELECT * INTO assignment FROM supplier_roster_purchaser(supplier);',
    $replacement$  IF TG_TABLE_NAME = 'labor_fee_confirmations' THEN
    SELECT supplier_code INTO code FROM production_quotes WHERE id = NEW.production_quote_id;
  ELSE code := NEW.supplier_code;
  END IF;
  IF code IS NULL THEN
    SELECT * INTO assignment FROM supplier_roster_purchaser(supplier);
  ELSE
    SELECT a.union_id, coalesce(u.name, a.union_id) AS display_name, u.id AS user_id,
      CASE WHEN a.union_id IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object(
        'id', a.union_id, 'id_type', 'union_id', 'name', coalesce(u.name, a.union_id))) END AS person
      INTO assignment FROM reference_records r JOIN supplier_identities i ON i.source_roster_id = r.id
      CROSS JOIN LATERAL (SELECT nullif(btrim(r.payload #>> '{fields,采购员}'), '') AS union_id) a
      LEFT JOIN users u ON u.feishu_union_id = a.union_id
      WHERE i.supplier_code = code AND r.category = '供应商花名册' AND r.deleted_at IS NULL FOR SHARE OF r;
  END IF;$replacement$);
  body := replace(body, '  assignment record;', E'  assignment record;\n  code text;');
  -- Installing the new link during a marker-only write must retain 127's purchaser guard.
  body := replace(body, $match$new_row - 'payload' - 'updated_at'$match$, $replace$new_row - 'payload' - 'updated_at' - 'supplier_code'$replace$);
  body := replace(body, $match$old_row - 'payload' - 'updated_at'$match$, $replace$old_row - 'payload' - 'updated_at' - 'supplier_code'$replace$);
  body := replace(body, $match$IF new_row->'payload' IS DISTINCT FROM old_row->'payload'$match$,
    $guard$IF (new_row->>'supplier_code' IS NOT DISTINCT FROM old_row->>'supplier_code'
      OR (old_row->>'supplier_code' IS NULL AND new_row->>'supplier_code' =
        aibj_supplier_code_for_name(coalesce(new_row->>'supplier_name', new_row #>> '{payload,supplier}'))))
      AND new_row->'payload' IS DISTINCT FROM old_row->'payload'$guard$);
  EXECUTE format('CREATE OR REPLACE FUNCTION apply_supplier_roster_purchaser() RETURNS trigger LANGUAGE plpgsql AS %L', body);
END;
$$;
DROP TRIGGER production_orders_roster_purchaser ON production_orders;
DROP TRIGGER production_quotes_roster_purchaser ON production_quotes;
DROP TRIGGER supplier_contracts_roster_purchaser ON supplier_contracts;
CREATE TRIGGER production_orders_roster_purchaser BEFORE INSERT OR UPDATE OF payload, supplier_code ON production_orders
  FOR EACH ROW EXECUTE FUNCTION apply_supplier_roster_purchaser();
CREATE TRIGGER production_quotes_roster_purchaser BEFORE INSERT OR UPDATE OF payload, supplier_name, purchaser_union_id, supplier_code ON production_quotes
  FOR EACH ROW EXECUTE FUNCTION apply_supplier_roster_purchaser();
CREATE TRIGGER supplier_contracts_roster_purchaser BEFORE INSERT OR UPDATE OF payload, supplier_name, owner_id, supplier_code ON supplier_contracts
  FOR EACH ROW EXECUTE FUNCTION apply_supplier_roster_purchaser();

-- Backfill all historical business rows, retaining ambiguous/unknown names as NULL.
UPDATE production_orders SET supplier_code = aibj_supplier_code_for_name(payload->>'supplier')
  WHERE aibj_supplier_code_for_name(payload->>'supplier') IS NOT NULL;
UPDATE production_quotes SET supplier_code = aibj_supplier_code_for_name(supplier_name)
  WHERE aibj_supplier_code_for_name(supplier_name) IS NOT NULL;
UPDATE supplier_contracts c SET supplier_code = aibj_supplier_code_for_name(c.supplier_name)
  WHERE aibj_supplier_code_for_name(c.supplier_name) IS NOT NULL
    AND (c.production_quote_id IS NULL OR EXISTS (
      SELECT 1 FROM production_quotes pq WHERE pq.id = c.production_quote_id AND pq.supplier_code IS NOT NULL
    ));

-- Purchaser changes follow exact links even after rename; unlinked legacy records retain old behavior.
CREATE OR REPLACE FUNCTION propagate_supplier_roster_purchaser() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE supplier text; suppliers text[];
BEGIN
  IF current_setting('aibj.supplier_roster_batch', true) = 'true' THEN RETURN NEW; END IF;
  IF NEW.category <> '供应商花名册' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.deleted_at IS NOT DISTINCT FROM NEW.deleted_at
    AND OLD.payload #> '{fields,供应商名称}' IS NOT DISTINCT FROM NEW.payload #> '{fields,供应商名称}'
    AND OLD.payload #> '{fields,采购员}' IS NOT DISTINCT FROM NEW.payload #> '{fields,采购员}' THEN RETURN NEW; END IF;
  IF NEW.deleted_at IS NULL THEN
    UPDATE production_orders SET payload = payload WHERE deleted_at IS NULL AND supplier_code = NEW.supplier_code;
    UPDATE production_quotes SET purchaser_union_id = purchaser_union_id WHERE deleted_at IS NULL AND supplier_code = NEW.supplier_code;
    UPDATE supplier_contracts SET payload = payload, version = version + 1 WHERE deleted_at IS NULL AND supplier_code = NEW.supplier_code;
    UPDATE labor_fee_confirmations l SET snapshot = l.snapshot FROM production_quotes pq
      WHERE l.production_quote_id = pq.id AND l.deleted_at IS NULL AND pq.deleted_at IS NULL AND pq.supplier_code = NEW.supplier_code;
  END IF;
  suppliers := ARRAY[nullif(btrim(NEW.payload #>> '{fields,供应商名称}'), '')];
  IF TG_OP = 'UPDATE' THEN suppliers := suppliers || nullif(btrim(OLD.payload #>> '{fields,供应商名称}'), ''); END IF;
  FOR supplier IN SELECT DISTINCT value FROM unnest(suppliers) AS names(value) WHERE value IS NOT NULL LOOP
    IF NOT EXISTS(SELECT 1 FROM supplier_roster_purchaser(supplier)) THEN CONTINUE; END IF;
    UPDATE production_orders SET payload = payload WHERE deleted_at IS NULL AND supplier_code IS NULL AND btrim(payload->>'supplier') = supplier;
    UPDATE production_quotes SET purchaser_union_id = purchaser_union_id WHERE deleted_at IS NULL AND supplier_code IS NULL AND btrim(supplier_name) = supplier;
    UPDATE supplier_contracts SET payload = payload, version = version + 1 WHERE deleted_at IS NULL AND supplier_code IS NULL AND btrim(supplier_name) = supplier;
    UPDATE labor_fee_confirmations l SET snapshot = l.snapshot FROM production_quotes pq
      WHERE l.production_quote_id = pq.id AND l.deleted_at IS NULL AND pq.deleted_at IS NULL
        AND pq.supplier_code IS NULL AND btrim(pq.supplier_name) = supplier;
  END LOOP;
  PERFORM pg_notify('aibj_quote_updated', '{"recordId":"supplier-roster","tableId":"","action":"supplier_roster_changed"}');
  RETURN NEW;
END;
$$;
