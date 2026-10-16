ALTER TABLE outbox_messages
  ADD COLUMN IF NOT EXISTS last_error text;
