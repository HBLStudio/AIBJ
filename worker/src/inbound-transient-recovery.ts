type Queryable = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<{ id: string; record_id: string }> }>
}

/** Requeue known temporary read failures only; never pretend a failed read succeeded. */
export async function recoverTransientInboundReads(db: Queryable) {
  const result = await db.query(
    `WITH candidates AS (
       SELECT id, attempts, last_error, available_at
         FROM jobs
        WHERE job_type IN ('feishu.quote.sync', 'feishu.new_quote.sync')
          AND status = 'dead_letter'
          AND last_error IN ('Data not ready, please try again later', 'external_request_timeout')
          AND NULLIF(btrim(payload->>'recordId'), '') IS NOT NULL
          AND COALESCE(payload->>'outboxId', '') = ''
          AND COALESCE(payload->>'action', 'changed') IN ('added', 'changed')
          AND (leased_until IS NULL OR leased_until < now())
        ORDER BY created_at, id
        LIMIT 500 FOR UPDATE SKIP LOCKED
     ), restored AS (
       UPDATE jobs j
          SET status = 'retrying', available_at = now() + ((60 + random() * 60) * interval '1 second'),
              leased_until = NULL, lease_owner = NULL, dead_lettered_at = NULL, completed_at = NULL
         FROM candidates c WHERE j.id = c.id
       RETURNING j.id, j.payload, j.available_at, c.attempts, c.last_error, c.available_at AS previous_available_at
     ), restored_events AS (
       UPDATE inbound_events e SET status = 'pending', processed_at = NULL
         FROM restored r
        WHERE e.event_id = r.payload->>'eventId' AND e.record_id = r.payload->>'recordId'
          AND (r.payload->>'tableId' IS NULL OR e.table_id = r.payload->>'tableId')
          AND e.status = 'failed' RETURNING e.event_id
     ), restored_sync_records AS (
       UPDATE feishu_sync_records s SET status = 'retrying', completed_at = NULL, updated_at = now()
         FROM restored r
        WHERE s.event_id = r.payload->>'eventId' AND s.record_id = r.payload->>'recordId'
          AND (r.payload->>'tableId' IS NULL OR s.table_id = r.payload->>'tableId')
          AND s.status = 'failed' RETURNING s.id
     ), audited AS (
       INSERT INTO audit_logs (action, entity_type, entity_id, before_value, after_value, source)
       SELECT 'sync_job.retry', 'sync_job', id,
              jsonb_build_object('status', 'dead_letter', 'attempts', attempts, 'lastError', last_error,
                                 'availableAt', previous_available_at),
              jsonb_build_object('status', 'retrying', 'attempts', attempts, 'availableAt', available_at,
                                 'reason', 'transient_inbound_read_recovery'), 'worker'
         FROM restored RETURNING id
     )
     SELECT id, payload->>'recordId' AS record_id FROM restored`,
  )
  return result.rows
}
