CREATE TABLE labor_detail_sets (
  labor_fee_confirmation_id uuid PRIMARY KEY REFERENCES labor_fee_confirmations(id) ON DELETE CASCADE,
  version integer NOT NULL DEFAULT 1,
  rows jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER labor_detail_sets_set_updated_at BEFORE UPDATE ON labor_detail_sets
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
