-- Allow deleting a public_business_creations row ONLY for a labor entry whose
-- business records have already been hard-deleted in the same transaction.
-- Updates and all other deletes remain strictly immutable.
CREATE OR REPLACE FUNCTION aibj_guard_public_creation_registry()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_setting('aibj.allow_deleted_labor_registry_cleanup', true) = 'on'
      AND OLD.entity_type = 'labor'
      AND NOT EXISTS (SELECT 1 FROM production_quotes WHERE id = OLD.entity_id)
      AND NOT EXISTS (SELECT 1 FROM labor_fee_confirmations WHERE production_quote_id = OLD.entity_id) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'public_creation_source_immutable';
  END IF;
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'public_creation_source_immutable'; END IF;
  IF (NEW.entity_type = 'quote' AND EXISTS (SELECT 1 FROM quotes WHERE id = NEW.entity_id))
    OR (NEW.entity_type = 'labor' AND EXISTS (SELECT 1 FROM production_quotes WHERE id = NEW.entity_id)) THEN
    RAISE EXCEPTION 'public_creation_requires_new_record';
  END IF;
  RETURN NEW;
END;
$$;
