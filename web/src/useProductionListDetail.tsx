import { useEffect, useState, type RefObject } from 'react'
import type { DocumentNode } from '../../shared/document-relationships'
import { DocumentDetailModal } from './DocumentDetailModal'
import type { ProductionListRecord } from './productionWorkspaceTypes'

export function useProductionListDetail(records: ProductionListRecord[], table: RefObject<HTMLElement | null>, refresh: () => void) {
  const [session, setSession] = useState<{ items: DocumentNode[]; index: number } | null>(null)
  const [returningRow, setReturningRow] = useState<string | null>(null)

  function open(record: ProductionListRecord) {
    const index = records.findIndex(item => item.id === record.id)
    if (index < 0) return
    const items = records.map(({ id, businessId, sku }): DocumentNode => ({ kind: 'production', id, businessId: businessId ?? null, sku }))
    setSession({ items, index })
  }

  useEffect(() => {
    if (!returningRow) return
    const frame = requestAnimationFrame(() => {
      const row = table.current?.querySelector<HTMLTableRowElement>(`tr[data-production-record="${CSS.escape(returningRow)}"]`)
      setReturningRow(null)
      if (!row) return
      const trigger = row.querySelector<HTMLElement>('[data-production-detail-trigger]')
      const target = trigger?.getClientRects().length ? trigger : row
      target.focus({ preventScroll: true })
      const left = table.current?.scrollLeft ?? 0
      row.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      if (table.current) table.current.scrollLeft = left
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        for (const cell of row.cells) cell.animate([{ backgroundColor: '#cceee2' }, { backgroundColor: getComputedStyle(cell).backgroundColor }], { duration: 1400, easing: 'ease-out' })
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [returningRow, table])

  const current = session?.items[session.index]
  const dialog = session && current && <DocumentDetailModal record={current}
    onMutated={refresh}
    onClose={() => { setSession(null); setReturningRow(current.id) }}
    listNavigation={{ index: session.index, total: session.items.length, step: direction => {
      const index = session.index + direction
      if (session.items[index]) setSession({ ...session, index })
    } }} />
  return { open, returningRow, dialog }
}
