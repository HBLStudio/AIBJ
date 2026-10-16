ALTER TABLE auth_sessions
  ADD COLUMN IF NOT EXISTS acting_as_role text;

CREATE INDEX IF NOT EXISTS auth_sessions_acting_role_idx
  ON auth_sessions (acting_as_role)
  WHERE acting_as_role IS NOT NULL;
