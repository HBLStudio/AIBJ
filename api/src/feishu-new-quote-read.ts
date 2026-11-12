import type { AppConfig } from '../../shared/config.js'
import { parseBaseRecord, type BaseRecord } from './feishu-base.js'
import { isObject } from './feishu-base-media.js'
import { readQuoteRecord } from './feishu-quote-read.js'

// batch_get wraps lookup/formula results in { type, value }. The labor
// consumers already support the legacy inner arrays (including text, users,
// attachments, dates, and multi-select options). Do not flatten those arrays.
export function normalizeNewQuoteReadFields(fields: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).map(([key, value]) => {
    if (!isObject(value) || typeof value.type !== 'number') return [key, value]
    if (!Number.isInteger(value.type) || value.type < 1 || !Object.hasOwn(value, 'value')
      || (!Array.isArray(value.value) && value.value !== null)) throw new Error('feishu_base_record_invalid')
    return [key, value.value]
  }))
}

export async function readNewQuoteRecord(config: AppConfig, baseToken: string, tableId: string, recordId: string): Promise<BaseRecord> {
  const record = parseBaseRecord(await readQuoteRecord(config, baseToken, tableId, recordId))
  if (!record?.fields) throw new Error('feishu_base_record_invalid')
  // Validate the raw bounded structure before removing its lookup wrappers.
  // Omitted cells remain absent, and existing merge rules decide local ownership.
  return { ...record, fields: normalizeNewQuoteReadFields(record.fields) }
}
