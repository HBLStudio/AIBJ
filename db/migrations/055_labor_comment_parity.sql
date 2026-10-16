ALTER TABLE labor_comments DROP CONSTRAINT IF EXISTS labor_comments_comment_type_check;
ALTER TABLE labor_comments ADD CONSTRAINT labor_comments_comment_type_check
  CHECK (comment_type IN ('general', 'business_note', 'follower_note', 'quoter_note'));

CREATE TABLE IF NOT EXISTS labor_comment_attachments (
  comment_id uuid NOT NULL REFERENCES labor_comments(id) ON DELETE CASCADE,
  asset_id uuid NOT NULL REFERENCES file_assets(id),
  PRIMARY KEY (comment_id, asset_id)
);

CREATE TABLE IF NOT EXISTS labor_comment_mentions (
  comment_id uuid NOT NULL REFERENCES labor_comments(id) ON DELETE CASCADE,
  mentioned_union_id text NOT NULL,
  mentioned_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (comment_id, mentioned_union_id)
);

CREATE INDEX IF NOT EXISTS labor_comment_mentions_recipient_idx
  ON labor_comment_mentions (mentioned_union_id, created_at DESC);

CREATE TABLE IF NOT EXISTS labor_comment_requests (
  idempotency_key text PRIMARY KEY,
  labor_fee_confirmation_id uuid NOT NULL REFERENCES labor_fee_confirmations(id),
  owner_union_id text NOT NULL,
  request_fingerprint text NOT NULL,
  comment_id uuid REFERENCES labor_comments(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS labor_comment_feishu_links (
  comment_id uuid PRIMARY KEY REFERENCES labor_comments(id) ON DELETE CASCADE,
  feishu_record_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
