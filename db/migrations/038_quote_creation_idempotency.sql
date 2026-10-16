CREATE TABLE quote_creation_requests (
  idempotency_key text PRIMARY KEY,
  owner_union_id text NOT NULL,
  request_fingerprint text NOT NULL,
  quote_ids uuid[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
