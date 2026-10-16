CREATE TABLE feishu_sync_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sync_type_id text NOT NULL,
  event_name text NOT NULL,
  source_table_name text NOT NULL,
  source_table_url text,
  source_record_id text,
  local_table_name text NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'retrying', 'succeeded', 'failed')),
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  last_error text,
  event_id text NOT NULL,
  table_id text NOT NULL,
  record_id text NOT NULL,
  job_type text NOT NULL,
  feishu_record_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, table_id, record_id)
);

CREATE TRIGGER feishu_sync_records_set_updated_at BEFORE UPDATE ON feishu_sync_records
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
