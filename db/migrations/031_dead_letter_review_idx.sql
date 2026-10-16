CREATE INDEX jobs_dead_letter_review_idx
  ON jobs (dead_lettered_at DESC NULLS LAST, created_at DESC, id DESC)
  WHERE status = 'dead_letter';
