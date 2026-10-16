UPDATE outbox_messages AS outbox
SET status = 'dead_letter', processed_at = COALESCE(outbox.processed_at, now())
WHERE outbox.status IN ('pending', 'retrying', 'running')
  AND EXISTS (
    SELECT 1
    FROM jobs
    WHERE jobs.status = 'dead_letter'
      AND jobs.payload->>'outboxId' = outbox.id::text
  );
