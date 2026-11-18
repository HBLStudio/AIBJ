type Queryable = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>>; rowCount?: number | null }>
}

export type CoalescedInboundSyncJob = {
  id: string
  payload: Record<string, unknown>
}

function payloadObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

export async function completeSiblingInboundSyncJobs(
  db: Queryable,
  input: { jobId: string; jobType: string; recordId: string; createdBefore: Date; skipDeleted?: boolean },
): Promise<CoalescedInboundSyncJob[]> {
  const completed = await db.query(
    `UPDATE jobs
        SET status = 'completed',
            completed_at = now(),
            leased_until = NULL,
            lease_owner = NULL,
            last_error = NULL
      WHERE job_type = $4
        AND (status IN ('pending', 'retrying')
          OR (job_type IN ('feishu.quote.sync', 'feishu.new_quote.sync') AND status = 'dead_letter'
            AND last_error IN ('Data not ready, please try again later', 'external_request_timeout', 'feishu_rate_limited', 'feishu_rate_cooldown')
            AND COALESCE(payload->>'action', 'changed') IN ('added', 'changed')))
        AND (leased_until IS NULL OR leased_until < now())
        AND available_at <> 'infinity'::timestamptz
        AND id <> $1
        AND payload->>'recordId' = $2
        AND created_at <= $3
        AND (available_at <= $3
          OR (job_type IN ('feishu.quote.sync', 'feishu.new_quote.sync')
            AND last_error IN ('Data not ready, please try again later', 'external_request_timeout', 'feishu_rate_limited', 'feishu_rate_cooldown')
            AND COALESCE(payload->>'reason', '') <> 'formula_refresh'))
        AND COALESCE(payload->>'outboxId', '') = ''
        AND ($5::boolean IS NOT TRUE OR COALESCE(payload->>'action', '') <> 'deleted')
      RETURNING id, payload`,
    [input.jobId, input.recordId, input.createdBefore, input.jobType, input.skipDeleted === true],
  )
  const siblings = (completed.rows ?? []).flatMap((row) => {
    const id = typeof row.id === 'string' ? row.id : ''
    if (!id) return []
    return [{ id, payload: payloadObject(row.payload) }]
  })
  const eventIds = siblings.flatMap((job) => {
    const eventId = job.payload.eventId
    return typeof eventId === 'string' && eventId ? [eventId] : []
  })
  if (eventIds.length) {
    await db.query(
      `UPDATE inbound_events
          SET status = 'processed',
              processed_at = now(),
              attempts = attempts + 1
        WHERE record_id = $1
          AND event_id = ANY($2::text[])
          AND status IN ('pending', 'failed')`,
      [input.recordId, eventIds],
    )
  }
  return siblings
}

export async function completeSiblingQuoteSyncJobs(
  db: Queryable,
  input: { jobId: string; recordId: string; createdBefore: Date },
): Promise<CoalescedInboundSyncJob[]> {
  return completeSiblingInboundSyncJobs(db, { ...input, jobType: 'feishu.quote.sync' })
}
