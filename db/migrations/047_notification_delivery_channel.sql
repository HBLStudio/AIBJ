-- Keep the in-app notification center independent from Feishu message delivery.
ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS delivery_channel text NOT NULL DEFAULT 'system';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'notifications'::regclass
      AND conname = 'notifications_delivery_channel_chk'
  ) THEN
    ALTER TABLE notifications
      ADD CONSTRAINT notifications_delivery_channel_chk
      CHECK (delivery_channel IN ('system', 'feishu'));
  END IF;
END $$;

-- Existing workflow notifications were created for both channels; action and
-- sync lifecycle entries are local-only unless explicitly marked otherwise.
UPDATE notifications
SET delivery_channel = 'feishu'
WHERE notification_type IN (
  'quote.submit_review', 'quote.approve', 'quote.return', 'quote.transfer',
  'quote.comment', 'quote.recognition_success'
);

ALTER TABLE notifications
  ALTER COLUMN feishu_status SET DEFAULT 'not_applicable';

UPDATE notifications
SET feishu_status = CASE WHEN delivery_channel = 'feishu' THEN 'pending' ELSE 'not_applicable' END
WHERE feishu_status = 'pending';

CREATE INDEX IF NOT EXISTS notifications_delivery_channel_idx
  ON notifications (delivery_channel, feishu_status, created_at)
  WHERE delivery_channel = 'feishu' AND feishu_status IN ('pending', 'retrying');
