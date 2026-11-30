CREATE TABLE supplier_collaboration_identity_approvals (
  contract_id uuid PRIMARY KEY REFERENCES supplier_contracts(id) ON DELETE CASCADE,
  supplier_code text NOT NULL REFERENCES supplier_identities(supplier_code),
  purchaser_union_id text NOT NULL,
  approved_by uuid NOT NULL REFERENCES users(id),
  approved_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE supplier_collaboration_attachment_versions (
  contract_id uuid NOT NULL REFERENCES supplier_contracts(id) ON DELETE CASCADE,
  supplier_code text NOT NULL REFERENCES supplier_identities(supplier_code),
  attachment_id text NOT NULL,
  version text NOT NULL,
  source_digest text NOT NULL CHECK (source_digest ~ '^[a-f0-9]{64}$'),
  data_scope text NOT NULL CHECK (data_scope IN ('正式业务', '隔离测试')),
  manifest jsonb NOT NULL,
  content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 20971520),
  approved_by uuid NOT NULL REFERENCES users(id),
  approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  revoked_at timestamptz,
  PRIMARY KEY (contract_id, attachment_id, version)
);

CREATE INDEX supplier_collaboration_attachment_approval_idx
  ON supplier_collaboration_attachment_versions (contract_id, supplier_code, data_scope, attachment_id, source_digest)
  WHERE revoked_at IS NULL;
