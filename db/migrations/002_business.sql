CREATE TABLE quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  feishu_record_id text UNIQUE,
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  status text NOT NULL DEFAULT 'draft',
  owner_id uuid REFERENCES users(id),
  final_amount numeric(18, 2),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  sync_status text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE TABLE quote_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id uuid NOT NULL REFERENCES quotes(id),
  version bigint NOT NULL,
  payload jsonb NOT NULL,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (quote_id, version)
);

CREATE TABLE quote_calculations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id uuid NOT NULL REFERENCES quotes(id),
  version bigint NOT NULL,
  result_amount numeric(18, 2) NOT NULL,
  inputs jsonb NOT NULL,
  rule_version text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE quote_reference_selections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id uuid NOT NULL REFERENCES quotes(id),
  reference_id uuid NOT NULL REFERENCES reference_records(id),
  source_version bigint NOT NULL,
  matched_conditions jsonb NOT NULL DEFAULT '{}'::jsonb,
  snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE labor_fee_confirmations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  feishu_record_id text UNIQUE,
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  status text NOT NULL DEFAULT 'draft',
  quote_id uuid REFERENCES quotes(id),
  owner_id uuid REFERENCES users(id),
  final_amount numeric(18, 2),
  snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  sync_status text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE TABLE supplier_contracts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  feishu_record_id text UNIQUE,
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  status text NOT NULL DEFAULT 'draft',
  supplier_name text NOT NULL,
  owner_id uuid REFERENCES users(id),
  final_amount numeric(18, 2),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  sync_status text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE TABLE production_order_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id uuid REFERENCES quotes(id),
  labor_fee_confirmation_id uuid REFERENCES labor_fee_confirmations(id),
  supplier_contract_id uuid REFERENCES supplier_contracts(id),
  external_order_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER quotes_set_updated_at BEFORE UPDATE ON quotes
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER labor_fee_confirmations_set_updated_at BEFORE UPDATE ON labor_fee_confirmations
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER supplier_contracts_set_updated_at BEFORE UPDATE ON supplier_contracts
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE INDEX quotes_active_status_idx ON quotes (status) WHERE deleted_at IS NULL;
CREATE INDEX labor_fee_confirmations_active_status_idx ON labor_fee_confirmations (status) WHERE deleted_at IS NULL;
CREATE INDEX supplier_contracts_active_status_idx ON supplier_contracts (status) WHERE deleted_at IS NULL;
