import { useQuery } from '@tanstack/react-query'
import { useProductionTableChoices } from './useProductionTableChoices'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import type { ProductionTableAccess, ProductionTableChoices } from './productionTableEditing'
import type { ProductionListRecord } from './productionWorkspaceTypes'

// Scoped editors maintain personnel without acquiring the assignment action.
export function useProductionScopedTableChoices(access: ProductionTableAccess, records: ProductionListRecord[]) {
  const existing = useProductionTableChoices(access, records)
  const enabled = access.roleCodes.includes('workspace_editor') && access.permissions?.editSalesFields === true
  const handlers = useQuery({
    queryKey: ['production-scoped-handlers', access.unionId, access.roleCodes],
    enabled,
    queryFn: () => requestJson<{ users: ProductionTableChoices['handlers'] }>('/api/production-orders/handlers'),
  })
  return {
    choices: enabled ? { ...existing.choices, handlers: handlers.data?.users ?? [] } : existing.choices,
    error: existing.error || (enabled && handlers.error ? readableApiError(handlers.error, '跟单员选项加载失败。') : null),
    retry: () => { existing.retry(); if (enabled) void handlers.refetch() },
  }
}
