-- At most one queued contact-directory sync. A running job may coexist with
-- the next daily pending job; completed jobs keep history and cannot reuse a
-- stable idempotency_key (unique across all statuses).
CREATE UNIQUE INDEX IF NOT EXISTS jobs_contact_sync_queued_idx
  ON jobs ((1))
  WHERE job_type = 'feishu.contact.sync'
    AND status IN ('pending', 'retrying');
