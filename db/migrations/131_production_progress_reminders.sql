-- Independent timing metadata: never rewrite business payloads or historical dates.
CREATE TABLE production_progress_observation_epoch (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  visible_snapshot pg_snapshot NOT NULL DEFAULT pg_current_snapshot()
);
INSERT INTO production_progress_observation_epoch DEFAULT VALUES;
CREATE TABLE production_progress_starts (
  production_order_id uuid PRIMARY KEY REFERENCES production_orders(id),
  started_at timestamptz,
  source text NOT NULL CHECK (source IN ('observed', 'history', 'missing')),
  history_checked boolean NOT NULL DEFAULT false,
  checked_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX production_progress_starts_due_idx ON production_progress_starts (started_at)
  WHERE started_at IS NOT NULL;

CREATE TABLE production_progress_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  summary_date date NOT NULL,
  recipient_type text NOT NULL CHECK (recipient_type IN ('union_id', 'chat_id')),
  recipient_id text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'empty', 'expired', 'uncertain')),
  first_send_attempt_at timestamptz,
  generation integer NOT NULL DEFAULT 0,
  message_id text,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (summary_date, recipient_type, recipient_id)
);
CREATE TABLE production_progress_delivery_items (
  delivery_id uuid NOT NULL REFERENCES production_progress_deliveries(id),
  production_order_id uuid NOT NULL REFERENCES production_orders(id),
  PRIMARY KEY (delivery_id, production_order_id)
);

CREATE FUNCTION capture_production_progress_start(order_id uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE candidate record;
BEGIN
  -- Serialize only timing capture, never lock business rows across network work.
  -- Separate transactions may change the two halves in either order.
  PERFORM pg_advisory_xact_lock(hashtext('production-progress-start:' || order_id::text));
  IF EXISTS (SELECT 1 FROM production_progress_starts WHERE production_order_id = order_id AND started_at IS NOT NULL) THEN RETURN; END IF;
  SELECT po.id INTO candidate FROM production_orders po
   WHERE po.id = order_id AND po.deleted_at IS NULL
     AND po.create_method <> 'excel' AND po.payload->>'productionFlow' IS DISTINCT FROM 'feishu'
     AND po.order_type IN ('样品', '大货') AND po.workflow_status IN ('待提交样品图', '待寄回样品')
     AND (SELECT CASE WHEN count(*) = 1 THEN bool_and(pq.contract_status = '已下发') ELSE false END
       FROM production_quotes pq WHERE pq.deleted_at IS NULL AND
       (pq.production_order_id = po.id OR (po.feishu_record_id IS NOT NULL AND pq.production_record_id = po.feishu_record_id
         AND NOT EXISTS (SELECT 1 FROM production_quotes direct WHERE direct.production_order_id = po.id AND direct.deleted_at IS NULL))));
  IF FOUND THEN
    INSERT INTO production_progress_starts (production_order_id, started_at, source)
    VALUES (order_id, clock_timestamp(), 'observed')
    ON CONFLICT (production_order_id) DO UPDATE SET started_at = EXCLUDED.started_at, source = 'observed', checked_at = EXCLUDED.checked_at
      WHERE production_progress_starts.started_at IS NULL;
  END IF;
END;
$$;

CREATE FUNCTION production_progress_order_enter() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' OR OLD.workflow_status IS DISTINCT FROM NEW.workflow_status THEN
    PERFORM capture_production_progress_start(NEW.id);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER production_progress_order_enter AFTER INSERT OR UPDATE OF workflow_status ON production_orders
  FOR EACH ROW EXECUTE FUNCTION production_progress_order_enter();

CREATE FUNCTION production_progress_contract_enter() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE related record;
BEGIN
  IF NEW.contract_status IS DISTINCT FROM '已下发' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.contract_status IS NOT DISTINCT FROM NEW.contract_status THEN RETURN NEW; END IF;
  FOR related IN SELECT id FROM production_orders
    WHERE id = NEW.production_order_id OR (feishu_record_id = NEW.production_record_id AND NEW.production_order_id IS NULL)
  LOOP PERFORM capture_production_progress_start(related.id); END LOOP;
  RETURN NEW;
END;
$$;
CREATE TRIGGER production_progress_contract_enter AFTER INSERT OR UPDATE OF contract_status ON production_quotes
  FOR EACH ROW EXECUTE FUNCTION production_progress_contract_enter();
