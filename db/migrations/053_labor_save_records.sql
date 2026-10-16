CREATE TABLE labor_save_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  labor_fee_confirmation_id uuid NOT NULL REFERENCES labor_fee_confirmations(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES users(id),
  action text NOT NULL,
  version bigint NOT NULL CHECK (version > 0),
  before_value jsonb NOT NULL DEFAULT '{}'::jsonb,
  after_value jsonb NOT NULL DEFAULT '{}'::jsonb,
  feishu_record_id text,
  sync_status text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX labor_save_records_labor_created_idx
  ON labor_save_records (labor_fee_confirmation_id, created_at DESC);
