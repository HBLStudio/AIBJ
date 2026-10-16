CREATE TABLE production_order_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  production_order_id uuid NOT NULL REFERENCES production_orders(id) ON DELETE CASCADE,
  author_union_id text NOT NULL,
  author_name text NOT NULL,
  body text NOT NULL DEFAULT '',
  comment_type text NOT NULL DEFAULT 'general',
  source_key text,
  approval_action text,
  withdrawn_at timestamptz,
  edited_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (comment_type IN ('general', 'private', 'quoter_note', 'supplier_note', 'business_note', 'follower_note'))
);

CREATE TABLE production_order_comment_attachments (
  comment_id uuid NOT NULL REFERENCES production_order_comments(id) ON DELETE CASCADE,
  asset_id uuid NOT NULL REFERENCES file_assets(id),
  PRIMARY KEY (comment_id, asset_id)
);

CREATE TABLE production_order_comment_mentions (
  comment_id uuid NOT NULL REFERENCES production_order_comments(id) ON DELETE CASCADE,
  mentioned_union_id text NOT NULL,
  mentioned_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (comment_id, mentioned_union_id)
);
