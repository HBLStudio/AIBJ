type JobWriter = { query: (sql: string, params?: unknown[]) => Promise<unknown> }
type JobPayload = Record<string, unknown>

function textValue(value: unknown) {
  return typeof value === 'string' && value.length > 0 ? value : null
}

export function jobIdempotencyKey(jobType: string, payload: JobPayload) {
  const outboxId = textValue(payload.outboxId)
  if (outboxId) return `${jobType}:${outboxId}`
  const notificationId = textValue(payload.notificationId)
  if (notificationId) return `${jobType}:${notificationId}`
  const syncRecordId = textValue(payload.syncRecordId)
  if (syncRecordId) {
    const status = textValue(payload.status)
    return status ? `${jobType}:${syncRecordId}:${status}` : `${jobType}:${syncRecordId}`
  }
  const eventId = textValue(payload.eventId)
  if (eventId) return `${jobType}:${eventId}:${textValue(payload.tableId) ?? ''}:${textValue(payload.recordId) ?? ''}`
  return null
}

export async function enqueueJob(
  client: JobWriter,
  jobType: string,
  payload: JobPayload,
  options?: { availableAt?: Date | string | null; idempotencyKey?: string | null },
) {
  const idempotencyKey = options?.idempotencyKey !== undefined ? options.idempotencyKey : jobIdempotencyKey(jobType, payload)
  await client.query(
    `INSERT INTO jobs (job_type, payload, idempotency_key, available_at)
     VALUES ($2, $1, $3, COALESCE($4::timestamptz, now()))
     ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING`,
    [payload, jobType, idempotencyKey, options?.availableAt ?? null],
  )
}
