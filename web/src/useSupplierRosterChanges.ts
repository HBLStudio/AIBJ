import { useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { subscribeSupplierRosterChanges } from './supplierRosterEvents'

export function useSupplierRosterChanges(refresh: () => void, enabled = true) {
  const latest = useRef(refresh)
  latest.current = refresh
  useEffect(() => {
    if (enabled) return subscribeSupplierRosterChanges(() => latest.current())
  }, [enabled])
}

export function useProductionPurchaserRefresh(orderId: string | null) {
  const queryClient = useQueryClient()
  useSupplierRosterChanges(() => {
    void queryClient.invalidateQueries({ queryKey: ['production-order-detail', orderId] })
  }, Boolean(orderId))
}
