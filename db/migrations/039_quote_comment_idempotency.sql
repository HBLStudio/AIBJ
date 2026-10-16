CREATE TABLE quote_comment_requests (
  idempotency_key text PRIMARY KEY,
  quote_id uuid NOT NULL REFERENCES quotes(id),
  owner_union_id text NOT NULL,
  request_fingerprint text NOT NULL,
  comment_id uuid REFERENCES quote_comments(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
