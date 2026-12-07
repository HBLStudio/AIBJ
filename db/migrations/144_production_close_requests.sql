ALTER TABLE production_orders
  ADD COLUMN IF NOT EXISTS close_status text,
  ADD COLUMN IF NOT EXISTS close_requested_by_union_id text,
  ADD COLUMN IF NOT EXISTS close_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS close_request_note text,
  ADD COLUMN IF NOT EXISTS close_reviewed_by_union_id text,
  ADD COLUMN IF NOT EXISTS close_reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS close_review_note text;

ALTER TABLE production_orders
  DROP CONSTRAINT IF EXISTS production_orders_workflow_status_check,
  DROP CONSTRAINT IF EXISTS production_orders_close_status_check;

ALTER TABLE production_orders
  ADD CONSTRAINT production_orders_workflow_status_check
    CHECK (workflow_status IN (
      '待指派跟单员',
      '待提交CAD',
      '待确认CAD',
      '待确认供应商',
      '待跟单填写SKU',
      '工费确认中',
      '待合同下单',
      '待提交模具影像',
      '待确认模具影像',
      '待寄回样品',
      '待提交样品图',
      '待确认样品',
      '待重新做判断',
      '待确认作废',
      '已完成',
      '已结单',
      '已作废'
    )),
  ADD CONSTRAINT production_orders_close_status_check
    CHECK (close_status IS NULL OR close_status IN ('待审核', '已通过', '已拒绝'));

CREATE INDEX IF NOT EXISTS production_orders_close_pending_idx
  ON production_orders (close_requested_at DESC)
  WHERE close_status = '待审核' AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS production_orders_closed_idx
  ON production_orders (close_reviewed_at DESC)
  WHERE workflow_status = '已结单' AND deleted_at IS NULL;

INSERT INTO roles (code, name)
VALUES ('production_closer', '生产结单审核')
ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name;

INSERT INTO permission_policies (workspace, role_code, action_key, effect, is_published)
SELECT source.workspace, source.role_code, source.action_key, 'allow', true
FROM (VALUES
  ('production', 'production_closer', 'workspace.access'),
  ('production', 'order_follower', 'production.request_close'),
  ('production', 'design_dev', 'production.request_close'),
  ('production', 'super_admin', 'production.request_close'),
  ('production', 'production_closer', 'production.approve_close'),
  ('production', 'production_closer', 'production.reject_close')
) AS source(workspace, role_code, action_key)
WHERE NOT EXISTS (
  SELECT 1 FROM permission_policies existing
   WHERE existing.workspace = source.workspace
     AND existing.role_code = source.role_code
     AND existing.action_key = source.action_key
     AND existing.work_identity IS NULL
     AND existing.record_status IS NULL
     AND existing.field_key IS NULL
     AND existing.effect = 'allow'
);

-- Assign the initial reviewer only when the local union_id identity is unique.
INSERT INTO role_assignments (user_id, role_id, is_active)
SELECT u.id, r.id, true
  FROM users u
  JOIN roles r ON r.code = 'production_closer'
 WHERE u.name = '曾小芳'
   AND u.is_active = true
   AND u.feishu_union_id IS NOT NULL
   AND u.feishu_union_id NOT LIKE 'ou_%'
   AND (SELECT count(*) FROM users same_name WHERE same_name.name = '曾小芳' AND same_name.is_active = true) = 1
   AND NOT EXISTS (
     SELECT 1 FROM role_assignments existing
      WHERE existing.user_id = u.id AND existing.role_id = r.id AND existing.work_identity IS NULL
   );
