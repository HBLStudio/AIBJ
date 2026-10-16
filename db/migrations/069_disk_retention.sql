-- Disk retention is a Worker-scheduled job (`ops.disk.retention`).
-- Queued-job uniqueness is enforced in application code by selecting
-- before insert. A one-row uniqueness constraint on jobs would need a
-- maintenance window on an existing database, so it is omitted here.
-- Duplicate pending jobs would still be idempotent.
SELECT 1;
