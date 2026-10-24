-- Share normal production owner permissions. Gray eligibility is enforced by the API.
INSERT INTO permission_policies (workspace, role_code, action_key, effect, is_published)
SELECT 'production', role.code, action.key, 'allow', true
FROM (VALUES ('design_dev'), ('quoter')) AS role(code)
CROSS JOIN (VALUES
  ('workspace.access'),
  ('production.order.create'),
  ('production.order.edit_sales'),
  ('production.confirm_order'),
  ('production.confirm_cad'),
  ('production.confirm_sample'),
  ('production.submit_mold_photos'),
  ('production.void'),
  ('production.mark_shipped')
) AS action(key)
WHERE NOT EXISTS (
  SELECT 1 FROM permission_policies existing
  WHERE existing.workspace = 'production'
    AND existing.role_code = role.code AND existing.action_key = action.key
    AND existing.work_identity IS NULL AND existing.record_status IS NULL
    AND existing.field_key IS NULL AND existing.effect = 'allow'
);
