CREATE TABLE quote_comment_mentions (
  comment_id uuid NOT NULL REFERENCES quote_comments(id) ON DELETE CASCADE,
  mentioned_union_id text NOT NULL,
  mentioned_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (comment_id, mentioned_union_id)
);

CREATE INDEX quote_comment_mentions_recipient_idx
  ON quote_comment_mentions (mentioned_union_id, created_at DESC);

CREATE TABLE comment_feishu_links (
  comment_id uuid PRIMARY KEY REFERENCES quote_comments(id) ON DELETE CASCADE,
  feishu_record_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS feishu_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS feishu_message_id text,
  ADD COLUMN IF NOT EXISTS feishu_image_key text;
