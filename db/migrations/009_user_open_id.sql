ALTER TABLE users
  ADD COLUMN IF NOT EXISTS feishu_open_id text;

CREATE UNIQUE INDEX IF NOT EXISTS users_feishu_open_id_uidx
  ON users (feishu_open_id)
  WHERE feishu_open_id IS NOT NULL;

ALTER TABLE auth_sessions
  ADD COLUMN IF NOT EXISTS open_id text;
