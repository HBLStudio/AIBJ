import { useCallback, useRef } from 'react'
import { applyDataWorkspaceNavOrder, reorderDataWorkspaceNav } from '../../shared/data-workspace-nav-order'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'

export function useDataWorkspaceNavOrder<T extends { category: string }>({
  tables,
  setTables,
  category,
  requestedTable,
  pinTable,
  setError,
}: {
  tables: T[]
  setTables: (tables: T[]) => void
  category: string | null
  requestedTable: string | null
  pinTable: (category: string) => void
  setError: (message: string | null) => void
}) {
  const pendingRef = useRef<string[] | null>(null)
  const tablesRef = useRef(tables)
  tablesRef.current = tables
  const categoryRef = useRef(category)
  categoryRef.current = category
  const requestedRef = useRef(requestedTable)
  requestedRef.current = requestedTable

  const applyIncomingTables = useCallback((incoming: T[]) => {
    const ordered = applyDataWorkspaceNavOrder(incoming, pendingRef.current ?? incoming.map((item) => item.category))
    setTables(ordered)
    return ordered
  }, [setTables])

  const reorder = useCallback((source: string, target: string, after: boolean) => {
    const previous = tablesRef.current
    const nextCategories = reorderDataWorkspaceNav(previous.map((item) => item.category), source, target, after)
    if (nextCategories.join('\0') === previous.map((item) => item.category).join('\0')) return
    const byCategory = new Map(previous.map((item) => [item.category, item]))
    pendingRef.current = nextCategories
    setTables(nextCategories.map((name) => byCategory.get(name)).filter((item): item is T => Boolean(item)))
    if (!requestedRef.current && categoryRef.current) pinTable(categoryRef.current)
    void requestJson<{ categories: string[] }>('/api/data/nav-order', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ categories: nextCategories }),
    }).then((saved) => {
      pendingRef.current = null
      setTables(applyDataWorkspaceNavOrder(tablesRef.current, saved.categories))
    }).catch((reason) => {
      pendingRef.current = null
      setTables(previous)
      setError(readableApiError(reason, '表顺序保存失败，请稍后重试。'))
    })
  }, [pinTable, setError, setTables])

  return { applyIncomingTables, reorder }
}
