import { useEffect, useRef, useState } from 'react'
import { productionRowHeight } from '../../shared/production-row-height'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import type { ProductionListRecord } from './productionWorkspaceTypes'

export function useProductionRowHeights(onSaved: (id: string, height: number) => void) {
  const [previews, setPreviews] = useState<Record<string, number>>({})
  const [saving, setSaving] = useState<Set<string>>(() => new Set())
  const [error, setError] = useState<string | null>(null)
  const requests = useRef(new Map<string, AbortController>())
  const latestSaved = useRef(onSaved)
  latestSaved.current = onSaved
  useEffect(() => {
    const pending = requests.current
    return () => { for (const controller of pending.values()) controller.abort(); pending.clear() }
  }, [])
  const cancel = (id: string) => setPreviews((current) => {
    if (!(id in current)) return current
    const next = { ...current }
    delete next[id]
    return next
  })
  const preview = (id: string, height: number) => setPreviews((current) => ({ ...current, [id]: productionRowHeight(height) }))
  const save = async (record: ProductionListRecord, height: number) => {
    const id = record.id
    if (requests.current.has(id)) return
    const rowHeight = productionRowHeight(height)
    if (rowHeight === productionRowHeight(record.rowHeight)) { cancel(id); return }
    const controller = new AbortController()
    requests.current.set(id, controller)
    preview(id, rowHeight)
    setSaving((current) => new Set(current).add(id))
    setError(null)
    try {
      const result = await requestJson<{ rowHeight: number }>('/api/production-workspace/' + encodeURIComponent(id) + '/row-height', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rowHeight }), signal: controller.signal,
      })
      if (controller.signal.aborted) return
      if (result.rowHeight !== rowHeight) throw new Error('Invalid row height response')
      latestSaved.current(id, result.rowHeight)
      cancel(id)
    } catch (reason) {
      if (controller.signal.aborted) return
      cancel(id)
      setError((record.businessId || record.sku || id) + '：行高保存失败，本页已恢复原高度；' + readableApiError(reason, '请刷新核对后重试。'))
    } finally {
      requests.current.delete(id)
      if (!controller.signal.aborted) setSaving((current) => { const next = new Set(current); next.delete(id); return next })
    }
  }
  return { heightOf: (record: ProductionListRecord) => previews[record.id] ?? productionRowHeight(record.rowHeight), preview, cancel, save, saving, error }
}
