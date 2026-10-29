import { useEffect, useState } from 'react'
import type { ProductionListRecord } from './productionWorkspaceTypes'

function readPreference(key: string): boolean | null {
  try { const value = localStorage.getItem(key); return value === 'true' ? true : value === 'false' ? false : null } catch { return null }
}

export function useProductionComments(unionId: string | null | undefined, records: ProductionListRecord[]) {
  const key = 'aibj.production-comments.v1.' + encodeURIComponent(unionId || 'anonymous')
  const [recordId, setRecordId] = useState<string | null>(null)
  const [manualCollapsed, setManualCollapsed] = useState(() => readPreference(key))
  const [emptyExpanded, setEmptyExpanded] = useState(false)
  const record = records.find((item) => item.id === recordId) ?? null
  useEffect(() => { setRecordId(null); setEmptyExpanded(false); setManualCollapsed(readPreference(key)) }, [key])
  useEffect(() => { if (recordId && !record) { setRecordId(null); setEmptyExpanded(false) } }, [record, recordId])
  const collapsed = record ? manualCollapsed ?? false : !emptyExpanded
  return {
    record,
    collapsed,
    select: (id: string) => { setRecordId(id); setEmptyExpanded(false) },
    toggle: () => {
      const next = !collapsed
      setManualCollapsed(next)
      if (!record) setEmptyExpanded(!next)
      try { localStorage.setItem(key, String(next)) } catch { /* Collapse remains usable without storage. */ }
    },
  }
}
