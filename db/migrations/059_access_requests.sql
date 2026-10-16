CREATE TABLE access_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  applicant_union_id text NOT NULL,
  applicant_name text NOT NULL,
  role_code text NOT NULL,
  role_name text NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewer_union_id text,
  reviewer_name text,
  reviewed_at timestamptz,
  grant_status text
    CHECK (grant_status IS NULL OR grant_status IN ('pending', 'succeeded', 'failed')),
  feishu_message_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX access_requests_pending_applicant_idx
  ON access_requests (applicant_union_id)
  WHERE status = 'pending';

CREATE INDEX access_requests_applicant_created_idx
  ON access_requests (applicant_union_id, created_at DESC);

CREATE TRIGGER access_requests_set_updated_at BEFORE UPDATE ON access_requests
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
