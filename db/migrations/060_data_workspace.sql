ALTER TABLE reference_records
  ALTER COLUMN feishu_record_id DROP NOT NULL;

ALTER TABLE reference_records
  ADD COLUMN IF NOT EXISTS sync_status text NOT NULL DEFAULT 'synced',
  ADD COLUMN IF NOT EXISTS last_sync_error text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE reference_records
  DROP CONSTRAINT IF EXISTS reference_records_sync_status_check;

ALTER TABLE reference_records
  ADD CONSTRAINT reference_records_sync_status_check
  CHECK (sync_status IN ('pending', 'synced', 'failed'));

DROP TRIGGER IF EXISTS reference_records_set_updated_at ON reference_records;
CREATE TRIGGER reference_records_set_updated_at BEFORE UPDATE ON reference_records
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

INSERT INTO permission_policies (workspace, role_code, action_key, effect, is_published)
SELECT source.workspace, source.role_code, source.action_key, source.effect, source.is_published
FROM (VALUES
  ('data', 'super_admin', 'workspace.access', 'allow', true),
  ('data', 'quoter', 'workspace.access', 'allow', true)
) AS source(workspace, role_code, action_key, effect, is_published)
WHERE NOT EXISTS (
  SELECT 1 FROM permission_policies existing
  WHERE existing.workspace = source.workspace
    AND existing.role_code = source.role_code
    AND existing.action_key = source.action_key
    AND existing.effect = source.effect
);
