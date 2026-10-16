CREATE TABLE quote_copy_requests (
  idempotency_key text PRIMARY KEY,
  source_quote_id uuid NOT NULL REFERENCES quotes(id),
  owner_union_id text NOT NULL,
  copied_quote_id uuid REFERENCES quotes(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
