import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { listBitableFields } from './feishu-base.js'
import { text } from './quote-store-formatters.js'

const MAX_PRE_RECOGNITION_OUTPUT = 16_000
const outputFieldIds = new Map<string, string>()

export function boundPreRecognitionOutput(value: unknown) {
  const raw = text(value).trim()
  if (!raw) return null
  return raw.slice(0, MAX_PRE_RECOGNITION_OUTPUT)
}

function parseEventFieldValue(value: unknown): unknown {
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return value
  try {
    return JSON.parse(trimmed) as unknown
  } catch {
    return value
  }
}

export function extractPreRecognitionEventOutput(payload: unknown, outputFieldId: string) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null
  const action = (payload as { action?: unknown }).action
  if (!action || typeof action !== 'object' || Array.isArray(action)) return null
  const after = (action as { after_value?: unknown }).after_value
  if (!Array.isArray(after)) return null
  const item = after.find((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false
    return (entry as { field_id?: unknown }).field_id === outputFieldId
  }) as { field_value?: unknown } | undefined
  if (!item) return null
  return boundPreRecognitionOutput(parseEventFieldValue(item.field_value))
}

async function outputFieldId(config: AppConfig, baseToken: string, tableId: string, fieldName: string) {
  const cacheKey = `${baseToken}:${tableId}:${fieldName}`
  const cached = outputFieldIds.get(cacheKey)
  if (cached) return cached
  const fields = await listBitableFields(config, baseToken, tableId)
  const field = fields.find((item) => item.field_name === fieldName)
  if (!field?.field_id) throw new Error('pre_recognition_output_field_missing')
  outputFieldIds.set(cacheKey, field.field_id)
  return field.field_id
}

export async function readPreRecognitionEventOutput(
  pool: Pool,
  config: AppConfig,
  input: { eventId: string; baseToken: string; tableId: string; recordId: string; fieldName: string },
) {
  const payloads: unknown[] = []
  const eventId = input.eventId.trim()
  if (eventId) {
    const exact = await pool.query<{ payload: unknown }>(
      `SELECT payload FROM inbound_events WHERE event_id = $1 AND table_id = $2 AND record_id = $3`,
      [eventId, input.tableId, input.recordId],
    )
    if (exact.rows[0]) payloads.push(exact.rows[0].payload)
  }
  const latest = await pool.query<{ payload: unknown }>(
    `SELECT payload FROM inbound_events
      WHERE table_id = $1 AND record_id = $2
      ORDER BY received_at DESC
      LIMIT 5`,
    [input.tableId, input.recordId],
  )
  for (const row of latest.rows) payloads.push(row.payload)
  if (!payloads.length) return null
  const fieldId = await outputFieldId(config, input.baseToken, input.tableId, input.fieldName)
  for (const payload of payloads) {
    const output = extractPreRecognitionEventOutput(payload, fieldId)
    if (output) return output
  }
  return null
}
