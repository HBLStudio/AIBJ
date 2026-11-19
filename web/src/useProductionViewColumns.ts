import { useEffect, useMemo, useState, useSyncExternalStore, type SetStateAction } from 'react'
import { ApiError, requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { clampProductionColumnWidth } from './productionColumnWidths'
import { createProductionPublicColumnsStore, loadProductionPublicColumns, normalizeProductionColumns, productionPublicColumnsKey, type ProductionColumns } from './productionPublicColumns'

const endpoint = '/api/production-workspace/public-columns'
export function useProductionViewColumns(unionId: string | null | undefined, personalSelected: boolean, initialPersonalColumns?: unknown) {
  const key = productionPublicColumnsKey(unionId)
  const store = useMemo(() => createProductionPublicColumnsStore({
    initial: loadProductionPublicColumns(unionId),
    load: async (signal) => (await requestJson<{ columns: unknown | null }>(endpoint, { signal })).columns ?? null,
    save: (columns, signal) => requestJson(endpoint, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(columns), signal, keepalive: true }),
    cache: (entry) => localStorage.setItem(key, JSON.stringify(entry)),
    errorText: (reason) => readableApiError(reason, reason instanceof ApiError && reason.status === 401 ? '登录状态已失效，请刷新后重试字段配置保存。' : '字段配置自动保存失败，当前配置已保留，请重试。'),
  }), [key, unionId])
  const preference = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const [personal, setPersonal] = useState(() => ({ key, columns: initialPersonalColumns ? normalizeProductionColumns(initialPersonalColumns) : preference.columns }))
  const columns = personalSelected && personal.key === key ? personal.columns : preference.columns
  useEffect(() => {
    if (!unionId) return
    void store.start()
    const flush = () => { void store.flush() }
    window.addEventListener('pagehide', flush)
    return () => { window.removeEventListener('pagehide', flush); store.stop() }
  }, [store, unionId])
  const setPart = <K extends keyof ProductionColumns>(part: K, value: SetStateAction<ProductionColumns[K]>) => {
    const apply = (previous: ProductionColumns): ProductionColumns => normalizeProductionColumns({ ...previous, [part]: typeof value === 'function' ? (value as (old: ProductionColumns[K]) => ProductionColumns[K])(previous[part]) : value })
    if (personalSelected) setPersonal((previous) => ({ key, columns: apply(previous.key === key ? previous.columns : preference.columns) }))
    else store.change(apply(store.getSnapshot().columns))
  }
  return {
    ...columns, preference, retry: store.retry,
    applyPersonal: (next: unknown) => setPersonal({ key, columns: normalizeProductionColumns(next) }),
    setOrder: (value: SetStateAction<string[]>) => setPart('order', value),
    setVisible: (value: SetStateAction<string[]>) => setPart('visible', value),
    setFrozen: (value: SetStateAction<string[]>) => setPart('frozen', value),
    columnWidths: {
      widths: columns.widths, widthOf: (field: string, fallback: number) => columns.widths[field] ?? fallback,
      change: (field: string, width: number) => { if (Number.isFinite(width)) setPart('widths', (previous) => ({ ...previous, [field]: clampProductionColumnWidth(field, width) })) },
      reset: (field?: string) => setPart('widths', (previous) => { const next = { ...previous }; if (field) delete next[field]; return field ? next : {} }),
    },
  }
}
