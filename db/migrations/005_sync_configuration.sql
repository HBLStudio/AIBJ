CREATE TABLE feishu_tables (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  app_token text NOT NULL,
  table_id text NOT NULL,
  table_name text NOT NULL,
  entity_type text NOT NULL,
  sync_scope text NOT NULL CHECK (sync_scope IN ('business', 'reference', 'excluded')),
  enabled boolean NOT NULL DEFAULT true,
  source_revision bigint,
  last_synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (app_token, table_id)
);

CREATE TABLE feishu_fields (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  feishu_table_id uuid NOT NULL REFERENCES feishu_tables(id) ON DELETE CASCADE,
  field_id text NOT NULL,
  field_name text NOT NULL,
  field_type text NOT NULL,
  ownership text NOT NULL CHECK (ownership IN ('system', 'feishu', 'ai', 'collaborative')),
  direction text NOT NULL CHECK (direction IN ('inbound', 'outbound', 'bidirectional', 'ignored')),
  enabled boolean NOT NULL DEFAULT true,
  mapping_version bigint NOT NULL DEFAULT 1,
  UNIQUE (feishu_table_id, field_id)
);

CREATE TABLE sync_cursors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  feishu_table_id uuid NOT NULL REFERENCES feishu_tables(id) ON DELETE CASCADE,
  cursor_type text NOT NULL CHECK (cursor_type IN ('initial_snapshot', 'incremental_reconcile')),
  cursor_value text,
  source_revision bigint,
  status text NOT NULL DEFAULT 'pending',
  last_error text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (feishu_table_id, cursor_type)
);

ALTER TABLE feishu_record_links
  ADD COLUMN last_seen_revision bigint,
  ADD COLUMN last_event_at timestamptz,
  ADD COLUMN last_sync_error text;

ALTER TABLE outbox_messages ADD COLUMN idempotency_key text;

CREATE UNIQUE INDEX outbox_messages_idempotency_idx
  ON outbox_messages (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TRIGGER feishu_tables_set_updated_at BEFORE UPDATE ON feishu_tables
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
