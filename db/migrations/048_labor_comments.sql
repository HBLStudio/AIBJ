CREATE TABLE labor_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  labor_fee_confirmation_id uuid NOT NULL REFERENCES labor_fee_confirmations(id) ON DELETE CASCADE,
  author_union_id text NOT NULL,
  author_name text NOT NULL,
  body text NOT NULL DEFAULT '',
  comment_type text NOT NULL DEFAULT 'general',
  approval_action text,
  source_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (comment_type IN ('general', 'business_note', 'follower_note')),
  UNIQUE (labor_fee_confirmation_id, source_key)
);

CREATE INDEX labor_comments_created_idx ON labor_comments (labor_fee_confirmation_id, created_at);
