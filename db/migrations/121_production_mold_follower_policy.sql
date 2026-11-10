-- Withdraw historical owner grants. Role/record ownership is also enforced by the API.
UPDATE permission_policies
   SET is_published = false
 WHERE workspace = 'production'
   AND action_key = 'production.submit_mold_photos'
   AND role_code IN ('sales', 'design_dev', 'quoter')
   AND effect = 'allow';

INSERT INTO permission_policies (workspace, role_code, action_key, effect, is_published)
SELECT 'production', source.role_code, source.action_key, 'allow', true
FROM (VALUES
  ('order_follower', 'production.submit_mold_photos'),
  ('super_admin', 'production.submit_mold_photos'),
  ('sales', 'production.confirm_mold'),
  ('design_dev', 'production.confirm_mold'),
  ('quoter', 'production.confirm_mold'),
  ('super_admin', 'production.confirm_mold')
) AS source(role_code, action_key)
WHERE NOT EXISTS (
  SELECT 1 FROM permission_policies existing
   WHERE existing.workspace = 'production'
     AND existing.role_code = source.role_code
     AND existing.action_key = source.action_key
     AND existing.work_identity IS NULL
     AND existing.record_status IS NULL
     AND existing.field_key IS NULL
     AND existing.effect = 'allow'
     AND existing.is_published = true
);
