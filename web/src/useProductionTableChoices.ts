import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import type { ProductionTableAccess, ProductionTableChoices } from './productionTableEditing'

export function useProductionTableChoices(access: ProductionTableAccess) {
  const handlersEnabled = Boolean(access.permissions?.canUseSameOwnerFields || access.permissions?.actions.includes('confirm_order') && access.permissions.editSalesFields)
  const handlers = useQuery({ queryKey: ['production-table-handlers', access.unionId, access.roleCodes], enabled: handlersEnabled, queryFn: () => requestJson<{ users: ProductionTableChoices['handlers'] }>('/api/production-orders/handlers') })
  const supplyEnabled = Boolean(access.permissions?.canUseSameOwnerFields || access.permissions?.actions.includes('confirm_supplier') && access.permissions.editFollowerFields && (!access.roleCodes.includes('sales') || access.roleCodes.includes('super_admin')))
  const quoters = useQuery({ queryKey: ['production-table-quoters', access.unionId, access.roleCodes], enabled: supplyEnabled, queryFn: () => requestJson<{ users: ProductionTableChoices['quoters'] }>('/api/production-workspace/quoters') })
  const suppliers = useQuery({ queryKey: ['production-table-suppliers', access.unionId, access.roleCodes], enabled: supplyEnabled, queryFn: () => requestJson<{ suppliers: ProductionTableChoices['suppliers'] }>('/api/production-workspace/suppliers') })
  const error = (handlersEnabled && handlers.error) || (supplyEnabled && (quoters.error || suppliers.error))
  const choices = useMemo(() => ({ handlers: handlersEnabled ? handlers.data?.users ?? [] : [], quoters: supplyEnabled ? quoters.data?.users ?? [] : [], suppliers: supplyEnabled ? suppliers.data?.suppliers ?? [] : [] }), [handlersEnabled, supplyEnabled, handlers.data, quoters.data, suppliers.data])
  return { choices, error: error ? readableApiError(error, '人员或供应商选项加载失败。') : null, retry: () => { if (handlersEnabled) void handlers.refetch(); if (supplyEnabled) { void quoters.refetch(); void suppliers.refetch() } } }
}
