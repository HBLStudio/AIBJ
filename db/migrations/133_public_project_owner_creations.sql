-- New trusted application creations only. No existing business rows are rewritten.
-- A direct labor entry has no original production order. Its price-increase
-- production must retain the exact labor source before role-derived marking.
ALTER TABLE production_orders ADD COLUMN source_production_quote_id uuid REFERENCES production_quotes(id);

CREATE TABLE public_business_creations (
  id uuid PRIMARY KEY,
  app text NOT NULL CHECK (app = 'jewelry-ai'),
  contract_version text NOT NULL CHECK (contract_version = 'project-owner-v1'),
  entity_type text NOT NULL CHECK (entity_type IN ('quote', 'labor')),
  entity_id uuid NOT NULL,
  owner_union_id text NOT NULL,
  actor_union_id text NOT NULL,
  source_project_id text NOT NULL,
  idempotency_key text NOT NULL,
  request_fingerprint text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (entity_type, entity_id),
  UNIQUE (app, entity_type, idempotency_key)
);

CREATE FUNCTION aibj_guard_public_creation_registry()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'public_creation_source_immutable'; END IF;
  IF (NEW.entity_type = 'quote' AND EXISTS (SELECT 1 FROM quotes WHERE id = NEW.entity_id))
    OR (NEW.entity_type = 'labor' AND EXISTS (SELECT 1 FROM production_quotes WHERE id = NEW.entity_id)) THEN
    RAISE EXCEPTION 'public_creation_requires_new_record';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER aibj_public_creation_registry_guard BEFORE INSERT OR UPDATE OR DELETE ON public_business_creations
  FOR EACH ROW EXECUTE FUNCTION aibj_guard_public_creation_registry();

-- Proof is regenerated from the registry, never accepted from ordinary payloads.
CREATE FUNCTION aibj_trusted_regular_creation()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  proof jsonb;
  registration record;
  source_payload jsonb;
  related_quote text;
  labor_source_payload jsonb;
BEGIN
  IF jsonb_typeof(NEW.payload) IS DISTINCT FROM 'object' THEN
    NEW.payload := jsonb_build_object('originalPayload', NEW.payload);
  END IF;
  NEW.payload := NEW.payload - 'trustedRegularCreation';
  IF TG_TABLE_NAME = 'production_orders' THEN
    SELECT payload INTO labor_source_payload FROM production_quotes WHERE id = NEW.source_production_quote_id FOR SHARE;
    IF labor_source_payload->>'testRecordOwnerUnionId' = 'on_e9362053db85b48d80c567124032c039' THEN
      NEW.payload := NEW.payload || jsonb_build_object('testRecordOwnerUnionId', 'on_e9362053db85b48d80c567124032c039');
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    -- Existing rows cannot acquire an exemption, including old test rows.
    proof := OLD.payload->'trustedRegularCreation';
  ELSE
    SELECT * INTO registration FROM public_business_creations
      WHERE entity_id = NEW.id AND TG_TABLE_NAME IN ('quotes', 'production_quotes')
        AND entity_type = CASE TG_TABLE_NAME WHEN 'quotes' THEN 'quote' ELSE 'labor' END;
    IF FOUND THEN
      -- Registration must precede its new root in this same transaction.
      -- A later registration cannot change a prior business row.
      proof := jsonb_build_object('app', registration.app, 'contractVersion', registration.contract_version,
        'creationId', registration.id::text);
    ELSIF TG_TABLE_NAME = 'production_orders' THEN
      SELECT payload INTO source_payload FROM quotes WHERE id = NEW.quote_id FOR SHARE;
      proof := source_payload->'trustedRegularCreation';
      IF proof IS NULL THEN
        SELECT payload INTO source_payload FROM production_orders WHERE id = NEW.source_production_order_id FOR SHARE;
        proof := source_payload->'trustedRegularCreation';
      END IF;
      IF proof IS NULL THEN proof := labor_source_payload->'trustedRegularCreation'; END IF;
    ELSIF TG_TABLE_NAME = 'production_quotes' THEN
      SELECT payload INTO source_payload FROM production_orders
        WHERE id = NEW.production_order_id OR (NULLIF(aibj_trim_identity(NEW.production_record_id), '') IS NOT NULL
          AND feishu_record_id = NEW.production_record_id) ORDER BY id LIMIT 1 FOR SHARE;
      proof := source_payload->'trustedRegularCreation';
      IF proof IS NULL THEN
        SELECT payload INTO source_payload FROM production_quotes WHERE id = NEW.source_production_quote_id FOR SHARE;
        proof := source_payload->'trustedRegularCreation';
      END IF;
      IF proof IS NULL THEN
        related_quote := COALESCE(NEW.payload #>> '{fields,关联报价ID,0,text}',
          NEW.payload #>> '{fields,关联报价ID,0}', NEW.payload #>> '{fields,关联报价ID}');
        SELECT payload INTO source_payload FROM quotes
          WHERE id::text = related_quote OR feishu_record_id = related_quote ORDER BY id LIMIT 1 FOR SHARE;
        proof := source_payload->'trustedRegularCreation';
      END IF;
    END IF;
  END IF;
  IF proof IS NOT NULL THEN NEW.payload := NEW.payload || jsonb_build_object('trustedRegularCreation', proof); END IF;
  RETURN NEW;
END;
$$;

-- Run after roster assignment and before the existing role/test-preservation rule.
CREATE TRIGGER zy_aibj_quote_regular_proof BEFORE INSERT OR UPDATE ON quotes
  FOR EACH ROW EXECUTE FUNCTION aibj_trusted_regular_creation();
CREATE TRIGGER zy_aibj_order_regular_proof BEFORE INSERT OR UPDATE ON production_orders
  FOR EACH ROW EXECUTE FUNCTION aibj_trusted_regular_creation();
CREATE TRIGGER zy_aibj_labor_regular_proof BEFORE INSERT OR UPDATE ON production_quotes
  FOR EACH ROW EXECUTE FUNCTION aibj_trusted_regular_creation();

CREATE FUNCTION aibj_propagate_labor_order_source_test()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.payload->>'testRecordOwnerUnionId' = 'on_e9362053db85b48d80c567124032c039' THEN
    UPDATE production_orders SET payload = payload || jsonb_build_object('testRecordOwnerUnionId', 'on_e9362053db85b48d80c567124032c039')
      WHERE source_production_quote_id = NEW.id
        AND payload->>'testRecordOwnerUnionId' IS DISTINCT FROM 'on_e9362053db85b48d80c567124032c039';
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER aibj_labor_order_source_test AFTER INSERT OR UPDATE ON production_quotes
  FOR EACH ROW EXECUTE FUNCTION aibj_propagate_labor_order_source_test();

-- Preserve the exact installed role matcher as a separate function. Explicit
-- persisted/inherited test marks always win over a trusted application proof.
-- Keep the original function OID so existing callers use the new rule too.
DO $$
DECLARE body text;
BEGIN
  SELECT prosrc INTO STRICT body FROM pg_proc WHERE oid = 'aibj_is_test_record(jsonb)'::regprocedure;
  EXECUTE format('CREATE FUNCTION aibj_is_test_record_by_roles(row_value jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS %L', body);
END;
$$;
CREATE OR REPLACE FUNCTION aibj_is_test_record(row_value jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  payload jsonb := row_value->'payload';
  proof jsonb := payload->'trustedRegularCreation';
BEGIN
  IF payload->>'testRecordOwnerUnionId' = 'on_e9362053db85b48d80c567124032c039' THEN RETURN true; END IF;
  IF proof->>'app' = 'jewelry-ai' AND proof->>'contractVersion' = 'project-owner-v1'
    AND COALESCE(proof->>'creationId', '') <> '' THEN RETURN false; END IF;
  RETURN aibj_is_test_record_by_roles(row_value);
END;
$$;
