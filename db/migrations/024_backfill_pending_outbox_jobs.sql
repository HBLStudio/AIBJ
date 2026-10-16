INSERT INTO jobs (job_type, payload)
SELECT 'feishu.quote.status.update', jsonb_build_object(
  'quoteId', o.aggregate_id,
  'outboxId', o.id,
  'auditId', o.payload->>'auditId'
)
FROM outbox_messages o
WHERE o.topic = 'quote.status.changed'
  AND o.status IN ('pending', 'retrying')
  AND NOT EXISTS (
    SELECT 1
    FROM jobs j
    WHERE j.job_type = 'feishu.quote.status.update'
      AND j.payload->>'outboxId' = o.id::text
  );
