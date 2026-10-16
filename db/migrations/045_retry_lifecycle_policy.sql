-- max_attempts is total executions: initial execution + five automatic retries.
ALTER TABLE jobs ALTER COLUMN max_attempts SET DEFAULT 6;
UPDATE jobs
SET max_attempts = 6
WHERE status IN ('pending', 'retrying', 'running') AND max_attempts < 6;
