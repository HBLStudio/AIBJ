import { ApiError } from './apiClient'
import { readableApiError } from './errorMessages'
import { laborActionExpectedStatuses } from '../../shared/labor-actions'

export type LaborBatchResultItem = {
  recordId: string
  ok: boolean
  error?: string
  errorMessage?: string
  sku?: string | null
  laborStatus?: string | null
  feishuRecordId?: string | null
}

const MAX_FAILURE_DETAILS = 8

export function laborBatchItemLabel(item: Pick<LaborBatchResultItem, 'sku' | 'feishuRecordId' | 'recordId'>) {
  return item.sku?.trim() || item.feishuRecordId?.trim() || item.recordId
}

export function laborBatchItemReason(item: LaborBatchResultItem) {
  if (item.errorMessage) return item.errorMessage
  if (!item.error) return ''
  if (item.error === 'labor_status_mismatch' && item.laborStatus) {
    return `当前状态为「${item.laborStatus}」，不允许执行此操作`
  }
  return readableApiError(new ApiError(item.error, 400, item.error, null), '操作失败')
}

export function formatLaborBatchSummary(label: string, results: LaborBatchResultItem[]) {
  const failed = results.filter((item) => !item.ok)
  const success = results.length - failed.length
  const details = failed.slice(0, MAX_FAILURE_DETAILS).map((item) => `${laborBatchItemLabel(item)}：${laborBatchItemReason(item)}`)
  const extra = failed.length > MAX_FAILURE_DETAILS ? ` 另有 ${failed.length - MAX_FAILURE_DETAILS} 条失败。` : ''
  const detailText = details.length ? ` ${details.join('；')}。` : ''
  return `批量${label}完成：成功 ${success} 条，失败 ${failed.length} 条。${detailText}${extra}`.trim()
}

export function failedLaborBatchIds(results: LaborBatchResultItem[]) {
  return results.filter((item) => !item.ok).map((item) => item.recordId)
}

export function removeSuccessfulLaborIds(results: LaborBatchResultItem[]) {
  const successful = new Set(results.filter(item => item.ok).map(item => item.recordId))
  return (selected: Set<string>) => new Set([...selected].filter(id => !successful.has(id)))
}

export function selectedLaborStatusMismatches<T extends { id: string; sku?: string | null; laborStatus?: string | null }>(
  records: T[],
  selectedIds: Iterable<string>,
  action: string,
) {
  const selected = selectedIds instanceof Set ? selectedIds : new Set(selectedIds)
  const expected = laborActionExpectedStatuses(action)
  if (!expected.length) return []
  return records.filter((record) => selected.has(record.id) && !expected.includes(record.laborStatus ?? ''))
}

export function formatLaborStatusMismatchWarning(actionLabel: string, mismatches: Array<{ sku?: string | null; laborStatus?: string | null }>, selectedCount: number) {
  const samples = mismatches.slice(0, 5).map((item) => {
    const label = item.sku?.trim() || '未填写 SKU'
    return item.laborStatus ? `${label}（${item.laborStatus}）` : label
  })
  const extra = mismatches.length > 5 ? ` 等 ${mismatches.length} 条` : ''
  return `已选 ${selectedCount} 条中，当前页有 ${mismatches.length} 条状态不允许「${actionLabel}」：${samples.join('、')}${extra}。仍要继续？失败项会保留在选中列表。`
}
