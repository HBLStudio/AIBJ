import { useCallback, useEffect, useMemo, useState } from 'react'
import { clampProductionColumnWidth, loadProductionColumnWidths, parseProductionColumnWidths, productionColumnWidthKey } from './productionColumnWidths'
import { createDebouncedPreferenceWriter } from './useWorkspaceColumnPersistence'

export function useProductionColumnWidths(unionId?: string | null) {
  const key = productionColumnWidthKey(unionId)
  const [state, setState] = useState(() => ({ key, widths: loadProductionColumnWidths(key) }))
  const widths = useMemo(() => state.key === key ? state.widths : loadProductionColumnWidths(key), [key, state])
  const writer = useMemo(() => createDebouncedPreferenceWriter((value) => localStorage.setItem(key, value)), [key])
  useEffect(() => { writer.schedule(JSON.stringify(widths)) }, [widths, writer])
  useEffect(() => {
    window.addEventListener('pagehide', writer.flush)
    return () => { window.removeEventListener('pagehide', writer.flush); writer.flush() }
  }, [writer])
  const change = useCallback((field: string, width: number) => {
    if (!Number.isFinite(width)) return
    setState((current) => ({ key, widths: { ...(current.key === key ? current.widths : loadProductionColumnWidths(key)), [field]: clampProductionColumnWidth(field, width) } }))
  }, [key])
  const reset = useCallback((field?: string) => {
    setState((current) => {
      const next = { ...(current.key === key ? current.widths : loadProductionColumnWidths(key)) }
      if (field) delete next[field]
      return { key, widths: field ? next : {} }
    })
  }, [key])
  return { widths, apply: (value: Record<string, number>) => setState({ key, widths: parseProductionColumnWidths(JSON.stringify(value)) }), widthOf: (field: string, fallback: number) => widths[field] ?? fallback, change, reset }
}
