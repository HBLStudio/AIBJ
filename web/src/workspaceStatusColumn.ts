import { displayContractStatus } from './contractStatus'

/** Display preferences must never hide, unpin or move the combined status. */
export function pinWorkspaceStatusColumn<T extends string>(ids: readonly T[], status: T): T[] {
  return [status, ...ids.filter((id) => id !== status && id !== 'orderStatus')]
}

export function workspaceStatusText(workflow?: string | null, order?: string | null) {
  return `${workflow?.trim() || '—'}·${workspaceOrderStatusText(order)}`
}

export function workspaceOrderStatusText(order?: string | null) {
  return order?.trim() ? displayContractStatus(order) : '—'
}

export function workspaceStatusFilterLabel(field: string, workflowField = 'status') {
  return field === workflowField ? '流程状态' : field === 'orderStatus' ? '下单状态' : null
}

export function workspaceStatusFilterActive(filters: readonly { field: string }[], sortField: string, workflowField = 'status') {
  const matches = (field: string) => field === workflowField || field === 'orderStatus'
  return filters.some((filter) => matches(filter.field)) || matches(sortField)
}
