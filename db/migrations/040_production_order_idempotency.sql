CREATE TABLE production_order_requests (
  idempotency_key text PRIMARY KEY,
  quote_id uuid NOT NULL REFERENCES quotes(id),
  owner_union_id text NOT NULL,
  request_fingerprint text NOT NULL,
  order_id uuid REFERENCES production_orders(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
