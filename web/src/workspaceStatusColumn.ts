import { displayContractStatus } from './contractStatus'
import type { WorkspaceColumnFilter } from './workspaceListModel'

export type WorkspaceStatusFilterDraft = { values: string[]; empty?: 'empty' | 'not_empty' }

export function workspaceStatusFilterDraft(filters: readonly WorkspaceColumnFilter[], field: string): WorkspaceStatusFilterDraft {
  const filter = filters.find((item) => item.field === field)
  return { values: filter?.values ?? [], empty: filter?.empty }
}

export function applyWorkspaceStatusFilterDraft(
  current: readonly WorkspaceColumnFilter[],
  workflowField: string,
  draft: Record<string, WorkspaceStatusFilterDraft>,
): WorkspaceColumnFilter[] {
  const fields = [workflowField, 'orderStatus']
  const next = current.filter((item) => !fields.includes(item.field))
  for (const field of fields) {
    const filter = draft[field]
    if (!filter) continue
    if (filter.empty) next.push({ field, values: [], empty: filter.empty })
    else if (filter.values.length) next.push({ field, values: filter.values })
  }
  return next
}

/** Display preferences must never hide, unpin or move the combined status. */
export function pinWorkspaceStatusColumn<T extends string>(ids: readonly T[], status: T): T[] {
  return [status, ...ids.filter((id) => id !== status && id !== 'orderStatus')]
}

export function workspaceStatusText(workflow?: string | null, order?: string | null) {
  return `${workflow?.trim() || '—'}·${workspaceOrderStatusText(order)}`
}

export function workspaceOrderStatusText(order?: string | null) {
  const value = order?.trim()
  if (!value) return '—'
  if (value === '已变更' || value === '合同已变更' || value === '已变更未下发' || value === '已变更已下发') return '合同已变更'
  if (value === '已撤回' || value === '撤回工费审核') return '撤回工费审核'
  return displayContractStatus(value)
}

export function workspaceStatusFilterLabel(field: string, workflowField = 'status') {
  return field === workflowField ? '流程状态' : field === 'orderStatus' ? '下单状态' : null
}

export function workspaceStatusFilterActive(filters: readonly { field: string }[], sortField: string, workflowField = 'status') {
  const matches = (field: string) => field === workflowField || field === 'orderStatus'
  return filters.some((filter) => matches(filter.field)) || matches(sortField)
}
