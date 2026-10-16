CREATE TABLE contract_export_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES users(id),
  acting_as_role text,
  file_name text NOT NULL,
  record_count integer NOT NULL CHECK (record_count > 0),
  exported_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE contract_export_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  export_id uuid NOT NULL REFERENCES contract_export_records(id) ON DELETE CASCADE,
  contract_id uuid NOT NULL REFERENCES supplier_contracts(id) ON DELETE CASCADE,
  production_quote_id uuid NOT NULL REFERENCES production_quotes(id),
  feishu_record_id text,
  previous_status text,
  next_status text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX contract_export_records_created_idx ON contract_export_records (created_at DESC);
CREATE INDEX contract_export_items_contract_idx ON contract_export_items (contract_id, created_at DESC);

CREATE TABLE contract_save_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_contract_id uuid NOT NULL REFERENCES supplier_contracts(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES users(id),
  action text NOT NULL,
  version bigint NOT NULL CHECK (version > 0),
  before_value jsonb NOT NULL DEFAULT '{}'::jsonb,
  after_value jsonb NOT NULL DEFAULT '{}'::jsonb,
  feishu_record_id text,
  sync_status text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX contract_save_records_contract_created_idx
  ON contract_save_records (supplier_contract_id, created_at DESC);
