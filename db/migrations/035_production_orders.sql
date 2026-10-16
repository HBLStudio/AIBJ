CREATE TABLE production_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id uuid NOT NULL REFERENCES quotes(id),
  quote_version bigint NOT NULL,
  created_by uuid REFERENCES users(id),
  handler_union_id text,
  status text NOT NULL DEFAULT 'created',
  sync_status text NOT NULL DEFAULT 'pending',
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  feishu_record_id text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX production_orders_quote_idx ON production_orders (quote_id, created_at DESC);
CREATE INDEX production_orders_sync_idx ON production_orders (sync_status, created_at)
  WHERE sync_status IN ('pending', 'failed');

CREATE TRIGGER production_orders_set_updated_at BEFORE UPDATE ON production_orders
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
