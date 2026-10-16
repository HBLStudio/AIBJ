CREATE TABLE quote_sync_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_quote_id uuid NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
  source_quote_id uuid NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
  source_version bigint NOT NULL,
  material text NOT NULL,
  style text NOT NULL,
  source_fields jsonb NOT NULL DEFAULT '{}'::jsonb,
  source_rows jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '1 hour'),
  applied_at timestamptz
);

CREATE INDEX quote_sync_drafts_target_idx
  ON quote_sync_drafts (target_quote_id, created_at DESC)
  WHERE applied_at IS NULL;
