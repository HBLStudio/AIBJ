ALTER TABLE users DROP COLUMN IF EXISTS feishu_open_id;
ALTER TABLE auth_sessions DROP COLUMN IF EXISTS open_id;
