CREATE TABLE quote_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id uuid NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
  author_union_id text NOT NULL,
  author_name text NOT NULL,
  body text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE quote_comment_attachments (
  comment_id uuid NOT NULL REFERENCES quote_comments(id) ON DELETE CASCADE,
  asset_id uuid NOT NULL REFERENCES file_assets(id),
  PRIMARY KEY (comment_id, asset_id)
);

CREATE INDEX quote_comments_quote_created_idx ON quote_comments (quote_id, created_at);
