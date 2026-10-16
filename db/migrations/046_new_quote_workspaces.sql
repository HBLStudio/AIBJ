CREATE TABLE production_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_base_token text NOT NULL,
  source_table_id text NOT NULL,
  feishu_record_id text NOT NULL,
  production_record_id text,
  status text NOT NULL DEFAULT '报价处理',
  labor_type text,
  labor_status text,
  contract_status text,
  primary_quoter_union_id text,
  backup_quoter_union_id text,
  effective_quoter_union_id text,
  purchaser_union_id text,
  supplier_name text,
  final_amount numeric(18, 2),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  source_revision bigint,
  sync_status text NOT NULL DEFAULT 'pending',
  last_event_at timestamptz,
  last_sync_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (source_base_token, source_table_id, feishu_record_id)
);

CREATE INDEX production_quotes_labor_queue_idx
  ON production_quotes (effective_quoter_union_id, labor_status, updated_at DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX production_quotes_contract_queue_idx
  ON production_quotes (purchaser_union_id, contract_status, updated_at DESC)
  WHERE deleted_at IS NULL;

CREATE TRIGGER production_quotes_set_updated_at BEFORE UPDATE ON production_quotes
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE labor_fee_confirmations
  ADD COLUMN production_quote_id uuid REFERENCES production_quotes(id),
  ADD COLUMN source_revision bigint;
ALTER TABLE supplier_contracts
  ADD COLUMN production_quote_id uuid REFERENCES production_quotes(id),
  ADD COLUMN source_revision bigint;

CREATE UNIQUE INDEX labor_fee_confirmations_production_quote_idx
  ON labor_fee_confirmations (production_quote_id)
  WHERE production_quote_id IS NOT NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX supplier_contracts_production_quote_idx
  ON supplier_contracts (production_quote_id)
  WHERE production_quote_id IS NOT NULL AND deleted_at IS NULL;
