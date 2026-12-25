ALTER TABLE production_orders
  ADD COLUMN IF NOT EXISTS pause_status text,
  ADD COLUMN IF NOT EXISTS pause_requested_by_union_id text,
  ADD COLUMN IF NOT EXISTS pause_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS pause_request_note text,
  ADD COLUMN IF NOT EXISTS pause_confirmed_by_union_id text,
  ADD COLUMN IF NOT EXISTS pause_confirmed_at timestamptz,
  ADD COLUMN IF NOT EXISTS pause_confirm_note text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'production_orders_pause_status_check'
       AND conrelid = 'production_orders'::regclass
  ) THEN
    ALTER TABLE production_orders
      ADD CONSTRAINT production_orders_pause_status_check
        CHECK (pause_status IS NULL OR pause_status IN ('待确认暂停', '已暂停', '待确认启用'));
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS production_order_state_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  production_order_id uuid NOT NULL REFERENCES production_orders(id) ON DELETE CASCADE,
  change_type text NOT NULL CHECK (change_type IN ('pause', 'resume', 'void')),
  status text NOT NULL CHECK (status IN ('pending_confirm', 'confirmed', 'direct_voided')),
  workflow_status_before text,
  requested_by_union_id text NOT NULL,
  requested_by_name text,
  requested_at timestamptz NOT NULL DEFAULT now(),
  request_reason text,
  confirmed_by_union_id text,
  confirmed_by_name text,
  confirmed_at timestamptz,
  confirm_note text,
  confirmation_attachments jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO permission_policies (workspace, role_code, action_key, effect, is_published)
SELECT source.workspace, source.role_code, source.action_key, 'allow', true
FROM (VALUES
  ('production', 'sales', 'production.request_pause'),
  ('production', 'design_dev', 'production.request_pause'),
  ('production', 'super_admin', 'production.request_pause'),
  ('production', 'sales', 'production.request_resume'),
  ('production', 'design_dev', 'production.request_resume'),
  ('production', 'super_admin', 'production.request_resume'),
  ('production', 'order_follower', 'production.confirm_pause'),
  ('production', 'design_dev', 'production.confirm_pause'),
  ('production', 'super_admin', 'production.confirm_pause'),
  ('production', 'order_follower', 'production.confirm_resume'),
  ('production', 'design_dev', 'production.confirm_resume'),
  ('production', 'super_admin', 'production.confirm_resume')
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
