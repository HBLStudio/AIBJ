CREATE TABLE quote_sync_draft_requests (
  idempotency_key text PRIMARY KEY,
  owner_union_id text NOT NULL,
  target_quote_id uuid NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
  source_quote_id uuid NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
  draft_id uuid REFERENCES quote_sync_drafts(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
