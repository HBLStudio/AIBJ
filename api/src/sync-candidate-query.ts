import { parseJsonArray } from '../../shared/json.js'

export const syncCandidateColumns = {
  客户: { key: 'customer', type: 'text' },
  '系统 ID': { key: 'businessId', type: 'text' },
  '多维表格记录 ID': { key: 'feishuRecordId', type: 'text' },
  业务状态: { key: 'status', type: 'select' },
  最后修改: { key: 'updatedAt', type: 'text' },
  产品描述: { key: 'description', type: 'text' },
} as const

export type SyncCandidateColumn = keyof typeof syncCandidateColumns

export type SyncCandidateColumnFilter = {
  field: SyncCandidateColumn
  values: string[]
  empty?: 'empty' | 'not_empty'
}

export function parseSyncCandidateColumnFilters(value: unknown): SyncCandidateColumnFilter[] | null {
  const rawFilters = value === undefined ? [] : parseJsonArray(value, { maxItems: 6, maxChars: 8_000 })
  if (!rawFilters) return null
  const filters: SyncCandidateColumnFilter[] = []
  const usedFields = new Set<string>()
  for (const raw of rawFilters) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const item = raw as Record<string, unknown>
    if (typeof item.field !== 'string' || !(item.field in syncCandidateColumns) || usedFields.has(item.field)) return null
    if (!Array.isArray(item.values) || !item.values.every((entry) => typeof entry === 'string')) return null
    if (item.empty !== undefined && item.empty !== 'empty' && item.empty !== 'not_empty') return null
    const values = [...new Set(item.values.map((entry) => entry.trim()).filter(Boolean).slice(0, 100))]
    const empty = item.empty as 'empty' | 'not_empty' | undefined
    if (!values.length && !empty) continue
    usedFields.add(item.field)
    filters.push({ field: item.field as keyof typeof syncCandidateColumns, values, ...(empty ? { empty } : {}) })
  }
  return filters
}
