-- Reset the independent progress clock whenever a production order re-enters the target node.
-- This migration is separate from the initial reminder tables so already-installed databases receive the rule.
CREATE OR REPLACE FUNCTION capture_production_progress_start(order_id uuid, reset_start boolean DEFAULT false) RETURNS void LANGUAGE plpgsql AS $$
DECLARE candidate record; existing_start boolean := false;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('production-progress-start:' || order_id::text));
  IF NOT reset_start AND EXISTS (SELECT 1 FROM production_progress_starts WHERE production_order_id = order_id AND started_at IS NOT NULL) THEN RETURN; END IF;
  SELECT started_at IS NOT NULL INTO existing_start FROM production_progress_starts WHERE production_order_id = order_id;
  SELECT po.id INTO candidate FROM production_orders po
   WHERE po.id = order_id AND po.deleted_at IS NULL
     AND po.create_method <> 'excel' AND po.payload->>'productionFlow' IS DISTINCT FROM 'feishu'
     AND po.order_type IN ('样品', '大货') AND po.workflow_status IN ('待提交样品图', '待寄回样品')
     AND (SELECT CASE WHEN count(*) = 1 THEN bool_and(pq.contract_status = '已下发') ELSE false END
       FROM production_quotes pq WHERE pq.deleted_at IS NULL AND
       (pq.production_order_id = po.id OR (po.feishu_record_id IS NOT NULL AND pq.production_record_id = po.feishu_record_id
         AND NOT EXISTS (SELECT 1 FROM production_quotes direct WHERE direct.production_order_id = po.id AND direct.deleted_at IS NULL))));
  IF FOUND THEN
    INSERT INTO production_progress_starts (production_order_id, started_at, source, history_checked)
    VALUES (order_id, clock_timestamp(), 'observed', CASE WHEN reset_start AND existing_start THEN true ELSE false END)
    ON CONFLICT (production_order_id) DO UPDATE SET started_at = EXCLUDED.started_at, source = 'observed',
      history_checked = CASE WHEN reset_start AND existing_start THEN true ELSE production_progress_starts.history_checked END,
      checked_at = clock_timestamp()
      WHERE reset_start OR production_progress_starts.started_at IS NULL;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION production_progress_order_enter() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM capture_production_progress_start(NEW.id, false);
  ELSIF OLD.workflow_status IS DISTINCT FROM NEW.workflow_status THEN
    PERFORM capture_production_progress_start(NEW.id,
      NEW.workflow_status IN ('待提交样品图', '待寄回样品')
      AND OLD.workflow_status NOT IN ('待提交样品图', '待寄回样品'));
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION production_progress_contract_enter() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE related record;
BEGIN
  IF NEW.contract_status IS DISTINCT FROM '已下发' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.contract_status IS NOT DISTINCT FROM NEW.contract_status THEN RETURN NEW; END IF;
  FOR related IN SELECT id FROM production_orders
    WHERE id = NEW.production_order_id OR (feishu_record_id = NEW.production_record_id AND NEW.production_order_id IS NULL)
  LOOP PERFORM capture_production_progress_start(related.id,
    TG_OP = 'UPDATE' AND OLD.contract_status IS DISTINCT FROM '已下发'); END LOOP;
  RETURN NEW;
END;
$$;

DROP FUNCTION capture_production_progress_start(uuid);
