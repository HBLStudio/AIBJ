-- The roster is authoritative even for completed, voided and issued records.
-- No row means an unknown supplier; a row with a NULL purchaser means unassigned.
CREATE FUNCTION supplier_roster_purchaser(supplier text)
RETURNS TABLE (union_id text, display_name text, user_id uuid, person jsonb)
LANGUAGE sql VOLATILE AS $$
  SELECT assignment.union_id, COALESCE(u.name, assignment.union_id), u.id,
         CASE WHEN assignment.union_id IS NULL THEN '[]'::jsonb ELSE
           jsonb_build_array(jsonb_build_object('id', assignment.union_id,
             'id_type', 'union_id', 'name', COALESCE(u.name, assignment.union_id))) END
    FROM reference_records r
    CROSS JOIN LATERAL (
      SELECT NULLIF(BTRIM(r.payload #>> '{fields,采购员}'), '') AS union_id
    ) assignment
    LEFT JOIN users u ON u.feishu_union_id = assignment.union_id
   WHERE r.category = '供应商花名册' AND r.deleted_at IS NULL
     AND NULLIF(BTRIM(r.payload #>> '{fields,供应商名称}'), '') = NULLIF(BTRIM(supplier), '')
   FOR SHARE OF r
$$;

CREATE FUNCTION apply_supplier_roster_purchaser()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  supplier text;
  assignment record;
BEGIN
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
    IF TG_TABLE_NAME = 'production_quotes' THEN
      NEW.purchaser_union_id := assignment.union_id;
    ELSE
      NEW.owner_id := assignment.user_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER production_orders_roster_purchaser
BEFORE INSERT OR UPDATE OF payload ON production_orders
FOR EACH ROW EXECUTE FUNCTION apply_supplier_roster_purchaser();
CREATE TRIGGER production_quotes_roster_purchaser
BEFORE INSERT OR UPDATE OF payload, supplier_name, purchaser_union_id ON production_quotes
FOR EACH ROW EXECUTE FUNCTION apply_supplier_roster_purchaser();
CREATE TRIGGER supplier_contracts_roster_purchaser
BEFORE INSERT OR UPDATE OF payload, supplier_name, owner_id ON supplier_contracts
FOR EACH ROW EXECUTE FUNCTION apply_supplier_roster_purchaser();
CREATE TRIGGER labor_fee_confirmations_roster_purchaser
BEFORE INSERT OR UPDATE OF snapshot, production_quote_id ON labor_fee_confirmations
FOR EACH ROW EXECUTE FUNCTION apply_supplier_roster_purchaser();

CREATE FUNCTION propagate_supplier_roster_purchaser()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE supplier text;
BEGIN
  IF NEW.category <> '供应商花名册' OR NEW.deleted_at IS NOT NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.deleted_at IS NULL AND
       OLD.payload #> '{fields,供应商名称}' IS NOT DISTINCT FROM NEW.payload #> '{fields,供应商名称}' AND
       OLD.payload #> '{fields,采购员}' IS NOT DISTINCT FROM NEW.payload #> '{fields,采购员}' THEN
      RETURN NEW;
    END IF;
  END IF;
  supplier := NULLIF(BTRIM(NEW.payload #>> '{fields,供应商名称}'), '');
  IF supplier IS NULL THEN RETURN NEW; END IF;

  UPDATE production_orders SET payload = payload
   WHERE deleted_at IS NULL AND BTRIM(payload->>'supplier') = supplier;
  UPDATE production_quotes SET purchaser_union_id = purchaser_union_id
   WHERE deleted_at IS NULL AND BTRIM(supplier_name) = supplier;
  UPDATE supplier_contracts SET payload = payload, version = version + 1
   WHERE deleted_at IS NULL AND BTRIM(supplier_name) = supplier;
  UPDATE labor_fee_confirmations l SET snapshot = l.snapshot
    FROM production_quotes pq
   WHERE l.production_quote_id = pq.id AND l.deleted_at IS NULL
     AND pq.deleted_at IS NULL AND BTRIM(pq.supplier_name) = supplier;

  -- PostgreSQL delivers this invalidation only after the whole transaction commits.
  PERFORM pg_notify('aibj_quote_updated',
    '{"recordId":"supplier-roster","tableId":"","action":"supplier_roster_changed"}');
  RETURN NEW;
END;
$$;
CREATE TRIGGER reference_records_roster_purchaser
AFTER INSERT OR UPDATE OF payload, deleted_at ON reference_records
FOR EACH ROW EXECUTE FUNCTION propagate_supplier_roster_purchaser();

-- Correct existing assignments once; later writes are guarded by the triggers.
UPDATE production_orders po SET payload = po.payload
 WHERE po.deleted_at IS NULL AND EXISTS (SELECT 1 FROM supplier_roster_purchaser(po.payload->>'supplier'));
UPDATE production_quotes pq SET purchaser_union_id = pq.purchaser_union_id
 WHERE pq.deleted_at IS NULL AND EXISTS (SELECT 1 FROM supplier_roster_purchaser(pq.supplier_name));
UPDATE supplier_contracts c SET payload = c.payload, version = c.version + 1
 WHERE c.deleted_at IS NULL AND EXISTS (SELECT 1 FROM supplier_roster_purchaser(c.supplier_name));
UPDATE labor_fee_confirmations l SET snapshot = l.snapshot
 FROM production_quotes pq
 WHERE l.production_quote_id = pq.id AND l.deleted_at IS NULL AND pq.deleted_at IS NULL
   AND EXISTS (SELECT 1 FROM supplier_roster_purchaser(pq.supplier_name));
