-- Follow operations remain constrained by assignment, workflow and published denies in the API.
INSERT INTO permission_policies (workspace, role_code, action_key, effect, is_published)
SELECT 'production', 'design_dev', source.action_key, 'allow', true
FROM (VALUES
  ('production.order.edit_follower'),
  ('production.submit_cad'),
  ('production.confirm_supplier'),
  ('production.withdraw_submission'),
  ('production.confirm_void'),
  ('production.confirm_remake'),
  ('production.submit_sample_photos'),
  ('production.submit_mold_photos')
) AS source(action_key)
WHERE NOT EXISTS (
  SELECT 1 FROM permission_policies existing
  WHERE existing.workspace = 'production' AND existing.role_code = 'design_dev'
    AND existing.action_key = source.action_key AND existing.effect = 'allow'
    AND existing.is_published = true AND existing.work_identity IS NULL
    AND existing.record_status IS NULL AND existing.field_key IS NULL
);
