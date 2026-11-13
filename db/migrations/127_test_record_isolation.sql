-- This account was uniquely verified for the user-requested private test view.
-- Existing records are marked by a separately backed-up, bounded maintenance run.
-- No business rows are rewritten by installing these compatible triggers.
-- A metadata-only mark must not refresh a historical purchaser from the roster.
-- Ordinary business edits and explicit payload=payload roster refreshes still do.
CREATE OR REPLACE FUNCTION apply_supplier_roster_purchaser()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  supplier text;
  assignment record;
  old_row jsonb;
  new_row jsonb;
BEGIN
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME IN ('production_orders', 'production_quotes', 'supplier_contracts') THEN
    old_row := to_jsonb(OLD);
    new_row := to_jsonb(NEW);
    IF jsonb_typeof(new_row->'payload') = 'object' AND jsonb_typeof(old_row->'payload') = 'object' THEN
      IF new_row->'payload' IS DISTINCT FROM old_row->'payload'
        AND ((new_row->'payload') - 'testRecordOwnerUnionId' - 'contractWorkspaceDeletion')
          IS NOT DISTINCT FROM ((old_row->'payload') - 'testRecordOwnerUnionId' - 'contractWorkspaceDeletion')
        AND (new_row - 'payload' - 'updated_at') IS NOT DISTINCT FROM (old_row - 'payload' - 'updated_at') THEN
        RETURN NEW;
      END IF;
    END IF;
  END IF;
  IF TG_TABLE_NAME = 'production_orders' THEN
    supplier := NEW.payload->>'supplier';
  ELSIF TG_TABLE_NAME = 'labor_fee_confirmations' THEN
    SELECT supplier_name INTO supplier FROM production_quotes WHERE id = NEW.production_quote_id;
  ELSE
    supplier := NEW.supplier_name;
  END IF;
  SELECT * INTO assignment FROM supplier_roster_purchaser(supplier);
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'production_orders' THEN
    NEW.payload := NEW.payload || jsonb_build_object(
      'purchaserUnionId', assignment.union_id, 'purchaserName', assignment.display_name);
    IF jsonb_typeof(NEW.payload->'fields') = 'object' THEN
      NEW.payload := jsonb_set(NEW.payload, '{fields,采购员}', assignment.person);
    END IF;
  ELSIF TG_TABLE_NAME = 'labor_fee_confirmations' THEN
    NEW.snapshot := NEW.snapshot || jsonb_build_object('fields',
      CASE WHEN jsonb_typeof(NEW.snapshot->'fields') = 'object' THEN NEW.snapshot->'fields' ELSE '{}'::jsonb END
      || jsonb_build_object('采购员', assignment.person));
  ELSE
    NEW.payload := NEW.payload || jsonb_build_object('fields',
      CASE WHEN jsonb_typeof(NEW.payload->'fields') = 'object' THEN NEW.payload->'fields' ELSE '{}'::jsonb END
      || jsonb_build_object('采购员', assignment.person));
    IF TG_TABLE_NAME = 'production_quotes' THEN NEW.purchaser_union_id := assignment.union_id;
    ELSE NEW.owner_id := assignment.user_id; END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION aibj_trim_identity(value text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT btrim(value, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
$$;

CREATE OR REPLACE FUNCTION aibj_test_person_matches(value jsonb, depth integer DEFAULT 0)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  item jsonb;
  identity_type text;
  identity_value text;
BEGIN
  IF value IS NULL OR depth > 8 THEN RETURN false; END IF;
  IF jsonb_typeof(value) = 'string' THEN
    identity_value := value #>> '{}';
    IF length(identity_value) > 20000 OR identity_value !~ '^\s*[\[{]' THEN RETURN false; END IF;
    BEGIN
      RETURN aibj_test_person_matches(identity_value::jsonb, depth + 1);
    EXCEPTION WHEN invalid_text_representation THEN
      RETURN false;
    END;
  ELSIF jsonb_typeof(value) = 'array' THEN
    FOR item IN SELECT jsonb_array_elements(value) LOOP
      IF aibj_test_person_matches(item, depth + 1) THEN RETURN true; END IF;
    END LOOP;
  ELSIF jsonb_typeof(value) = 'object' THEN
    IF value ? 'users' THEN RETURN aibj_test_person_matches(value->'users', depth + 1); END IF;
    identity_type := COALESCE(value->>'id_type', value->>'idType');
    identity_value := COALESCE(value->>'union_id', value->>'id');
    RETURN (identity_type IS NULL OR identity_type = 'union_id')
      AND COALESCE(aibj_trim_identity(identity_value) = 'on_e9362053db85b48d80c567124032c039', false);
  END IF;
  RETURN false;
END;
$$;

CREATE OR REPLACE FUNCTION aibj_is_test_record(row_value jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  field_name text;
  payload jsonb := row_value->'payload';
  owner_union_id constant text := 'on_e9362053db85b48d80c567124032c039';
BEGIN
  IF payload->>'testRecordOwnerUnionId' = owner_union_id THEN RETURN true; END IF;
  FOREACH field_name IN ARRAY ARRAY['salesperson_union_id', 'handler_union_id', 'primary_quoter_union_id',
    'backup_quoter_union_id', 'effective_quoter_union_id', 'purchaser_union_id'] LOOP
    IF aibj_trim_identity(row_value->>field_name) = owner_union_id THEN RETURN true; END IF;
  END LOOP;
  FOREACH field_name IN ARRAY ARRAY['salespersonUnionId', 'handlerId', 'quoterUnionId', 'purchaserUnionId'] LOOP
    IF aibj_trim_identity(payload->>field_name) = owner_union_id THEN RETURN true; END IF;
  END LOOP;
  FOREACH field_name IN ARRAY ARRAY['业务员', '跟单员', '报价员', '备份报价员', '采购员', '设计开发', '设计师', '负责人'] LOOP
    IF aibj_test_person_matches(payload->'fields'->field_name) THEN RETURN true; END IF;
  END LOOP;
  RETURN false;
END;
$$;

CREATE OR REPLACE FUNCTION aibj_preserve_test_record()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  marked boolean := aibj_is_test_record(to_jsonb(NEW));
  inherited boolean := false;
  related_quote text;
  owner_union_id constant text := 'on_e9362053db85b48d80c567124032c039';
BEGIN
  IF TG_OP = 'UPDATE' THEN
    marked := marked OR OLD.payload->>'testRecordOwnerUnionId' = owner_union_id;
    IF OLD.payload ? 'contractWorkspaceDeletion' THEN
      NEW.payload := CASE WHEN jsonb_typeof(NEW.payload) = 'object' THEN NEW.payload
        ELSE jsonb_build_object('testRecordOriginalPayload', NEW.payload) END
        || jsonb_build_object('contractWorkspaceDeletion', OLD.payload->'contractWorkspaceDeletion');
    END IF;
  END IF;
  IF NOT COALESCE(marked, false) AND TG_TABLE_NAME = 'production_orders' THEN
    -- Lock even an unmarked source: an overlapping source mark must either be
    -- seen here, or run its propagation after this child has committed.
    PERFORM 1 FROM quotes q WHERE q.id = NEW.quote_id FOR SHARE;
    PERFORM 1 FROM production_orders po WHERE po.id = NEW.source_production_order_id FOR SHARE;
    SELECT EXISTS (SELECT 1 FROM quotes q WHERE q.id = NEW.quote_id
      AND q.payload->>'testRecordOwnerUnionId' = owner_union_id)
      OR EXISTS (SELECT 1 FROM production_orders po WHERE po.id = NEW.source_production_order_id
      AND po.payload->>'testRecordOwnerUnionId' = owner_union_id) INTO inherited;
  ELSIF NOT COALESCE(marked, false) AND TG_TABLE_NAME = 'production_quotes' THEN
    related_quote := COALESCE(NEW.payload #>> '{fields,关联报价ID,0,text}',
      NEW.payload #>> '{fields,关联报价ID,0}', NEW.payload #>> '{fields,关联报价ID}');
    PERFORM 1 FROM production_orders po WHERE po.id = NEW.production_order_id
      OR (NULLIF(aibj_trim_identity(NEW.production_record_id), '') IS NOT NULL AND po.feishu_record_id = NEW.production_record_id) FOR SHARE;
    PERFORM 1 FROM production_quotes pq WHERE pq.id = NEW.source_production_quote_id FOR SHARE;
    PERFORM 1 FROM quotes q WHERE NULLIF(aibj_trim_identity(related_quote), '') IS NOT NULL
      AND (q.id::text = related_quote OR q.feishu_record_id = related_quote) FOR SHARE;
    SELECT EXISTS (SELECT 1 FROM production_orders po
      WHERE (po.id = NEW.production_order_id
        OR (NULLIF(aibj_trim_identity(NEW.production_record_id), '') IS NOT NULL AND po.feishu_record_id = NEW.production_record_id))
      AND po.payload->>'testRecordOwnerUnionId' = owner_union_id)
      OR EXISTS (SELECT 1 FROM production_quotes pq WHERE pq.id = NEW.source_production_quote_id
      AND pq.payload->>'testRecordOwnerUnionId' = owner_union_id)
      OR EXISTS (SELECT 1 FROM quotes q WHERE NULLIF(aibj_trim_identity(related_quote), '') IS NOT NULL
      AND (q.id::text = related_quote OR q.feishu_record_id = related_quote)
      AND q.payload->>'testRecordOwnerUnionId' = owner_union_id) INTO inherited;
  END IF;
  IF COALESCE(marked, false) OR inherited THEN
    NEW.payload := CASE WHEN jsonb_typeof(NEW.payload) = 'object' THEN NEW.payload
      ELSE jsonb_build_object('testRecordOriginalPayload', NEW.payload) END
      || jsonb_build_object('testRecordOwnerUnionId', owner_union_id);
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION aibj_propagate_test_record()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  owner_union_id constant text := 'on_e9362053db85b48d80c567124032c039';
BEGIN
  IF NEW.payload->>'testRecordOwnerUnionId' IS DISTINCT FROM owner_union_id THEN RETURN NULL; END IF;
  IF TG_TABLE_NAME = 'quotes' THEN
    UPDATE production_orders SET payload = payload || jsonb_build_object('testRecordOwnerUnionId', owner_union_id)
      WHERE quote_id = NEW.id AND payload->>'testRecordOwnerUnionId' IS DISTINCT FROM owner_union_id;
    UPDATE production_quotes SET payload = payload || jsonb_build_object('testRecordOwnerUnionId', owner_union_id)
      WHERE COALESCE(payload #>> '{fields,关联报价ID,0,text}', payload #>> '{fields,关联报价ID,0}',
        payload #>> '{fields,关联报价ID}') IN (NEW.id::text, NULLIF(aibj_trim_identity(NEW.feishu_record_id), ''))
        AND payload->>'testRecordOwnerUnionId' IS DISTINCT FROM owner_union_id;
  ELSIF TG_TABLE_NAME = 'production_orders' THEN
    UPDATE production_orders SET payload = payload || jsonb_build_object('testRecordOwnerUnionId', owner_union_id)
      WHERE source_production_order_id = NEW.id AND id <> NEW.id
        AND payload->>'testRecordOwnerUnionId' IS DISTINCT FROM owner_union_id;
    UPDATE production_quotes SET payload = payload || jsonb_build_object('testRecordOwnerUnionId', owner_union_id)
      WHERE (production_order_id = NEW.id OR (NULLIF(aibj_trim_identity(NEW.feishu_record_id), '') IS NOT NULL AND production_record_id = NEW.feishu_record_id))
        AND payload->>'testRecordOwnerUnionId' IS DISTINCT FROM owner_union_id;
  ELSIF TG_TABLE_NAME = 'production_quotes' THEN
    UPDATE production_quotes SET payload = payload || jsonb_build_object('testRecordOwnerUnionId', owner_union_id)
      WHERE source_production_quote_id = NEW.id AND id <> NEW.id
        AND payload->>'testRecordOwnerUnionId' IS DISTINCT FROM owner_union_id;
    -- A production order displays its current labor quoter and purchaser too.
    UPDATE production_orders SET payload = payload || jsonb_build_object('testRecordOwnerUnionId', owner_union_id)
      WHERE (id = NEW.production_order_id OR (NULLIF(aibj_trim_identity(NEW.production_record_id), '') IS NOT NULL AND feishu_record_id = NEW.production_record_id))
        AND payload->>'testRecordOwnerUnionId' IS DISTINCT FROM owner_union_id;
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION aibj_preserve_contract_workspace_deletion()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM production_quotes pq WHERE pq.id = NEW.production_quote_id
    AND jsonb_typeof(pq.payload->'contractWorkspaceDeletion') = 'object') THEN
    IF TG_OP = 'INSERT' THEN RETURN NULL; END IF;
    NEW.deleted_at := COALESCE(OLD.deleted_at, now());
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER zz_aibj_quotes_preserve_test BEFORE INSERT OR UPDATE ON quotes
  FOR EACH ROW EXECUTE FUNCTION aibj_preserve_test_record();
CREATE TRIGGER zz_aibj_orders_preserve_test BEFORE INSERT OR UPDATE ON production_orders
  FOR EACH ROW EXECUTE FUNCTION aibj_preserve_test_record();
CREATE TRIGGER zz_aibj_labor_preserve_test BEFORE INSERT OR UPDATE ON production_quotes
  FOR EACH ROW EXECUTE FUNCTION aibj_preserve_test_record();
CREATE TRIGGER aibj_quotes_propagate_test AFTER INSERT OR UPDATE ON quotes
  FOR EACH ROW EXECUTE FUNCTION aibj_propagate_test_record();
CREATE TRIGGER aibj_orders_propagate_test AFTER INSERT OR UPDATE ON production_orders
  FOR EACH ROW EXECUTE FUNCTION aibj_propagate_test_record();
CREATE TRIGGER aibj_labor_propagate_test AFTER INSERT OR UPDATE ON production_quotes
  FOR EACH ROW EXECUTE FUNCTION aibj_propagate_test_record();
CREATE TRIGGER aibj_contract_preserve_deletion BEFORE INSERT OR UPDATE ON supplier_contracts
  FOR EACH ROW EXECUTE FUNCTION aibj_preserve_contract_workspace_deletion();
