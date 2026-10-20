ALTER TABLE users
  ADD COLUMN IF NOT EXISTS gray_enabled boolean NOT NULL DEFAULT false;
