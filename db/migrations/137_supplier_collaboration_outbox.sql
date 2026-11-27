-- 137_supplier_collaboration_outbox.sql
-- Per-contract monotonic sync state and transactional outbox for supplier collaboration integration.

CREATE TABLE IF NOT EXISTS supplier_contract_sync_state (
  contract_id UUID PRIMARY KEY REFERENCES supplier_contracts(id) ON DELETE CASCADE,
  last_sync_seq BIGINT NOT NULL DEFAULT 0 CHECK (last_sync_seq >= 0),
  last_snapshot_digest TEXT,
  first_issued_at TIMESTAMPTZ,
  first_lead_time_days INTEGER,
  first_due_date DATE,
  first_date_basis TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS supplier_collaboration_outbox (
  id UUID PRIMARY KEY,
  event_id TEXT NOT NULL UNIQUE,
  contract_id UUID NOT NULL REFERENCES supplier_contracts(id) ON DELETE CASCADE,
  sync_seq BIGINT NOT NULL CHECK (sync_seq > 0),
  event_type TEXT NOT NULL CHECK (event_type IN ('首次下发', '内容变化', '来源状态变化', '负责关系变化', '历史补推')),
  data_scope TEXT NOT NULL CHECK (data_scope IN ('正式业务', '隔离测试')),
  snapshot_digest TEXT NOT NULL CHECK (snapshot_digest ~ '^[a-f0-9]{64}$'),
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed', 'dead')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_error TEXT,
  receipt_id TEXT,
  business_status TEXT,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (contract_id, sync_seq)
);

CREATE INDEX IF NOT EXISTS supplier_collaboration_outbox_dispatch_idx
  ON supplier_collaboration_outbox (status, next_attempt_at)
  WHERE status IN ('pending', 'failed');
