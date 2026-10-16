import { payloadFieldText, payloadFields } from './new-quote-fields.js'
import type { LaborQueryRow } from './labor-workspace-access.js'

export type LaborBatchResultItem = {
  recordId: string
  ok: boolean
  error?: string
  status?: string
  sku?: string | null
  laborStatus?: string | null
  feishuRecordId?: string | null
}

export function laborBatchItemMeta(row: LaborQueryRow | null | undefined, recordId: string) {
  const fields = row ? payloadFields(row.fields) : {}
  return {
    recordId,
    sku: row ? payloadFieldText(fields.SKU) : null,
    laborStatus: row?.labor_status ?? null,
    feishuRecordId: row?.feishu_record_id ?? null,
  }
}

export function laborBatchResult(
  row: LaborQueryRow | null | undefined,
  recordId: string,
  extra: { ok: boolean; error?: string; status?: string },
): LaborBatchResultItem {
  return { ...laborBatchItemMeta(row, recordId), ...extra }
}
