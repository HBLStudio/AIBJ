import type { AppConfig } from '../../shared/config.js'
import { isObject, requestBase } from './feishu-base-media.js'

// batch_get is Feishu's replacement for the deprecated single-record GET.
// Keep the legacy value shapes consumed by quotation/recognition code.
function normalizeField(value: unknown): unknown {
  if (Array.isArray(value) && value.length > 0 && value.every(item => isObject(item) && item.type === 'text' && typeof item.text === 'string')) {
    return value.map(item => item.text as string).join('')
  }
  if (isObject(value) && value.type === 2 && Array.isArray(value.value) && value.value.length === 1 && typeof value.value[0] === 'number') {
    return value.value[0]
  }
  return value
}

export function normalizeQuoteReadFields(fields: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, normalizeField(value)]))
}

export async function readQuoteRecord(config: AppConfig, baseToken: string, tableId: string, recordId: string): Promise<unknown> {
  const data = await requestBase<{ records?: unknown[]; forbidden_record_ids?: string[]; absent_record_ids?: string[] }>(
    config,
    `/bitable/v1/apps/${encodeURIComponent(baseToken)}/tables/${encodeURIComponent(tableId)}/records/batch_get`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ record_ids: [recordId], user_id_type: 'union_id', automatic_fields: true }),
    },
  )
  if (data.forbidden_record_ids?.includes(recordId)) throw new Error('feishu_base_record_forbidden')
  if (data.absent_record_ids?.includes(recordId)) throw new Error('feishu_base_record_not_found')
  const record = Array.isArray(data.records) && data.records.length === 1 ? data.records[0] : null
  if (!isObject(record) || record.record_id !== recordId || !isObject(record.fields)) throw new Error('feishu_base_record_invalid')
  // Do not project a subset of fields: omitted keys here are empty source cells,
  // not a partial read. An invalid/missing record must fail before any DB write.
  return record
}
