CREATE TABLE manual_production_order_import_requests (
  idempotency_key text PRIMARY KEY,
  owner_union_id text NOT NULL,
  request_fingerprint text NOT NULL,
  order_ids uuid[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
