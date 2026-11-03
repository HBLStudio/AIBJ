-- A conflicting roster must not arbitrarily reassign historical business ownership.
-- Existing assignments remain until editors resolve the conflict; new records remain unassigned.
CREATE OR REPLACE FUNCTION supplier_roster_purchaser(supplier text)
RETURNS TABLE (union_id text, display_name text, user_id uuid, person jsonb)
LANGUAGE sql VOLATILE AS $$
  WITH assignments AS MATERIALIZED (
    SELECT NULLIF(BTRIM(r.payload #>> '{fields,采购员}'), '') AS union_id
      FROM reference_records r
     WHERE r.category = '供应商花名册' AND r.deleted_at IS NULL
       AND NULLIF(BTRIM(r.payload #>> '{fields,供应商名称}'), '') = NULLIF(BTRIM(supplier), '')
     FOR SHARE OF r
  ), chosen AS (
    SELECT MIN(a.union_id) AS union_id FROM assignments a
    HAVING COUNT(*) > 0 AND COUNT(DISTINCT COALESCE(a.union_id, '')) <= 1
  )
  SELECT chosen.union_id, COALESCE(u.name, chosen.union_id), u.id,
         CASE WHEN chosen.union_id IS NULL THEN '[]'::jsonb ELSE
           jsonb_build_array(jsonb_build_object('id', chosen.union_id, 'id_type', 'union_id',
             'name', COALESCE(u.name, chosen.union_id))) END
    FROM chosen LEFT JOIN users u ON u.feishu_union_id = chosen.union_id
$$;

CREATE OR REPLACE FUNCTION propagate_supplier_roster_purchaser()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE supplier text; suppliers text[];
BEGIN
  IF current_setting('aibj.supplier_roster_batch', true) = 'true' THEN RETURN NEW; END IF;
  IF NEW.category <> '供应商花名册' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NULL AND
       OLD.payload #> '{fields,供应商名称}' IS NOT DISTINCT FROM NEW.payload #> '{fields,供应商名称}' AND
       OLD.payload #> '{fields,采购员}' IS NOT DISTINCT FROM NEW.payload #> '{fields,采购员}' THEN RETURN NEW; END IF;
  END IF;
  suppliers := ARRAY[NULLIF(BTRIM(NEW.payload #>> '{fields,供应商名称}'), '')];
  IF TG_OP = 'UPDATE' THEN
    suppliers := suppliers || NULLIF(BTRIM(OLD.payload #>> '{fields,供应商名称}'), '');
  END IF;
  FOR supplier IN SELECT DISTINCT value FROM unnest(suppliers) AS names(value) WHERE value IS NOT NULL LOOP
  IF NOT EXISTS(SELECT 1 FROM supplier_roster_purchaser(supplier)) THEN CONTINUE; END IF;
  UPDATE production_orders SET payload = payload WHERE deleted_at IS NULL AND BTRIM(payload->>'supplier') = supplier;
  UPDATE production_quotes SET purchaser_union_id = purchaser_union_id WHERE deleted_at IS NULL AND BTRIM(supplier_name) = supplier;
  UPDATE supplier_contracts SET payload = payload, version = version + 1 WHERE deleted_at IS NULL AND BTRIM(supplier_name) = supplier;
  UPDATE labor_fee_confirmations l SET snapshot = l.snapshot FROM production_quotes pq
   WHERE l.production_quote_id = pq.id AND l.deleted_at IS NULL AND pq.deleted_at IS NULL AND BTRIM(pq.supplier_name) = supplier;
  END LOOP;
  PERFORM pg_notify('aibj_quote_updated', '{"recordId":"supplier-roster","tableId":"","action":"supplier_roster_changed"}');
  RETURN NEW;
END;
$$;
