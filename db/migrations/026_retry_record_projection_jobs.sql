UPDATE jobs AS j
SET status = 'pending', attempts = 0, available_at = now(), leased_until = NULL,
    lease_owner = NULL, last_error = NULL, completed_at = NULL, dead_lettered_at = NULL
WHERE j.status = 'dead_letter'
  AND j.job_type IN ('feishu.quote.status.update', 'feishu.quote.save-record')
  AND j.payload->>'outboxId' IN (
    SELECT id::text
    FROM outbox_messages
    WHERE status = 'dead_letter'
      AND topic IN ('quote.status.changed', 'feishu.quote.save-record')
  );

UPDATE outbox_messages AS o
SET status = 'pending', processed_at = NULL, last_error = NULL
WHERE o.status = 'dead_letter'
  AND o.topic IN ('quote.status.changed', 'feishu.quote.save-record')
  AND EXISTS (
    SELECT 1
    FROM jobs j
    WHERE j.status = 'pending'
      AND j.payload->>'outboxId' = o.id::text
  );
