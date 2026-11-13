-- Add the explicit sample-copy edge without changing the installed 127 rules.
-- Installing these functions/triggers does not rewrite any existing records.
CREATE FUNCTION aibj_sample_provenance_source_id(value jsonb)
RETURNS uuid LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF jsonb_typeof(value #> '{source,design_sample_match,production_quote_id}')
    IS DISTINCT FROM 'string' THEN RETURN NULL; END IF;
  BEGIN
    RETURN (value #>> '{source,design_sample_match,production_quote_id}')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RETURN NULL;
  END;
END;
$$;

CREATE FUNCTION aibj_inherit_sample_test_record()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  source_id uuid;
  owner_union_id constant text := 'on_e9362053db85b48d80c567124032c039';
BEGIN
  -- 127 has already preserved prior marks and processed current responsible roles.
  IF NEW.payload->>'testRecordOwnerUnionId' = owner_union_id THEN RETURN NEW; END IF;
  source_id := aibj_sample_provenance_source_id(NEW.payload);
  IF source_id IS NULL THEN RETURN NEW; END IF;
  -- Lock even an unmarked source. A concurrent source mark must be observed
  -- here, or propagate to this child after the child transaction commits.
  PERFORM 1 FROM production_quotes WHERE id = source_id FOR SHARE;
  IF EXISTS (SELECT 1 FROM production_quotes WHERE id = source_id
    AND payload->>'testRecordOwnerUnionId' = owner_union_id) THEN
    NEW.payload := NEW.payload || jsonb_build_object('testRecordOwnerUnionId', owner_union_id);
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION aibj_propagate_sample_test_record()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  owner_union_id constant text := 'on_e9362053db85b48d80c567124032c039';
BEGIN
  IF NEW.payload->>'testRecordOwnerUnionId' IS DISTINCT FROM owner_union_id THEN RETURN NULL; END IF;
  -- Marker-only updates retain business values under 127's roster guard.
  -- Existing 127 AFTER rules then propagate each child mark to its production.
  UPDATE production_quotes
    SET payload = payload || jsonb_build_object('testRecordOwnerUnionId', owner_union_id)
    WHERE id <> NEW.id
      AND aibj_sample_provenance_source_id(payload) = NEW.id
      AND payload->>'testRecordOwnerUnionId' IS DISTINCT FROM owner_union_id;
  RETURN NULL;
END;
$$;

-- This BEFORE name sorts after 127's zz_aibj_labor_preserve_test.
CREATE TRIGGER zz_aibj_sample_provenance_test BEFORE INSERT OR UPDATE ON production_quotes
  FOR EACH ROW EXECUTE FUNCTION aibj_inherit_sample_test_record();
CREATE TRIGGER aibj_sample_provenance_propagate_test AFTER INSERT OR UPDATE ON production_quotes
  FOR EACH ROW EXECUTE FUNCTION aibj_propagate_sample_test_record();
