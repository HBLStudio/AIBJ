CREATE TABLE silver_price_requests (
  idempotency_key text PRIMARY KEY,
  owner_union_id text NOT NULL,
  price text NOT NULL,
  period_id uuid REFERENCES silver_price_periods(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
