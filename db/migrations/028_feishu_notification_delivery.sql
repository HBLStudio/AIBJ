ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS feishu_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS feishu_message_id text,
  ADD COLUMN IF NOT EXISTS feishu_image_key text;

CREATE INDEX IF NOT EXISTS notifications_feishu_delivery_idx
  ON notifications (feishu_status, created_at)
  WHERE feishu_status IN ('pending', 'retrying');
