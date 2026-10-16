CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_union_id text NOT NULL,
  notification_type text NOT NULL,
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  entity_type text,
  entity_id uuid,
  action_url text,
  source text NOT NULL DEFAULT 'system',
  dedupe_key text,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX notifications_recipient_dedupe_idx
  ON notifications (recipient_union_id, dedupe_key)
  WHERE dedupe_key IS NOT NULL;
CREATE INDEX notifications_recipient_created_idx
  ON notifications (recipient_union_id, created_at DESC);
CREATE INDEX notifications_recipient_unread_idx
  ON notifications (recipient_union_id, created_at DESC)
  WHERE read_at IS NULL;
