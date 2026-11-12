import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { ProductionListRecord } from './productionWorkspaceTypes'
import { productionCellDisplayValue } from './productionSkuDisplay'
import { productionTableFieldAction } from './productionTableFieldPolicy'

export function ProductionReadonlyCell({ field, label, record, children }: { field: string; label: string; record: ProductionListRecord; children: ReactNode }) {
  const [viewing, setViewing] = useState(false)
  const viewer = useRef<HTMLTextAreaElement>(null)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => { if (viewing) { viewer.current?.focus(); viewer.current?.setSelectionRange(0, 0) } }, [viewing])
  if (productionTableFieldAction(field) === 'attachment') return children
  const close = () => {
    const cell = root.current?.closest<HTMLElement>('td[data-production-field]')
    setViewing(false)
    requestAnimationFrame(() => cell?.focus({ preventScroll: true }))
  }
  return <div ref={root} title="只读；可直接拖选文字复制，双击或按 Enter / F2 查看全文" className="min-w-0" onKeyDown={(event) => {
    if (viewing) { event.stopPropagation(); if (event.key === 'Escape') { event.preventDefault(); close() }; return }
  }}>
    {viewing ? <div data-production-readonly-viewer><textarea ref={viewer} readOnly aria-label={'查看 ' + (record.businessId || record.sku || record.id) + ' ' + label} value={productionCellDisplayValue(field, record)} onBlur={() => setViewing(false)} rows={3} spellCheck={false} className="block w-full min-w-0 resize-none select-text rounded border border-brand bg-white px-2 py-1.5 text-left text-sm leading-5 text-ink outline-none ring-2 ring-brand/15" style={{ height: 'calc(var(--production-row-height, 80px) - 12px)', minHeight: 48 }} /></div> : <>
      <div data-production-readonly-text className="min-w-0 cursor-text select-text">{children}</div>
      <button hidden tabIndex={-1} type="button" data-production-readonly-trigger aria-label={'查看 ' + (record.businessId || record.sku || record.id) + ' ' + label} onClick={(event) => { event.stopPropagation(); setViewing(true) }} />
    </>}
  </div>
}
