import { useEffect, useRef, type RefObject } from 'react'
import { productionClipboardFiles } from './productionTableAttachments'
import { productionTableAttachmentSlots, productionTableUploadSlot } from './productionTableFieldPolicy'
import { productionFieldById, type ProductionListRecord } from './productionWorkspaceTypes'
import type { ProductionTableAccess } from './productionTableEditing'
import type { ProductionTableAttachments } from './useProductionTableAttachments'
import { productionClipboardHasMatrix } from './productionClipboardData'

export function useProductionAttachmentPaste(table: RefObject<HTMLDivElement | null>, records: ProductionListRecord[], access: ProductionTableAccess, attachments: ProductionTableAttachments, busy: boolean) {
  const latest = useRef({ records, access, attachments, busy })
  latest.current = { records, access, attachments, busy }
  useEffect(() => {
    let hovered: HTMLElement | null = null
    let position: { x: number; y: number } | null = null
    const clear = () => { hovered?.removeAttribute('data-production-paste-target'); hovered = null }
    const locate = () => {
      const selected = table.current?.querySelector<HTMLElement>('td[data-production-active-cell=true]')
      const cell = selected ?? (position ? document.elementFromPoint(position.x, position.y)?.closest<HTMLElement>('td[data-production-field]') ?? null : null)
      if (!cell || !table.current?.contains(cell) || !(cell.dataset.productionField! in productionTableAttachmentSlots)) { clear(); return null }
      if (cell !== hovered) clear()
      hovered = cell
      const record = latest.current.records.find((item) => item.id === cell.closest<HTMLElement>('[data-production-record]')?.dataset.productionRecord)
      if (record && productionTableUploadSlot(cell.dataset.productionField!, record, latest.current.access)) cell.setAttribute('data-production-paste-target', 'true')
      else cell.removeAttribute('data-production-paste-target')
      return cell
    }
    const point = (event: PointerEvent) => { position = { x: event.clientX, y: event.clientY }; locate() }
    const leave = (event: PointerEvent) => { if (!event.relatedTarget) { position = null; clear() } }
    const blur = () => { position = null; clear() }
    const paste = (event: ClipboardEvent) => {
      const target = event.target
      if (table.current?.querySelector('td[data-production-active-cell=true],td[data-production-range-selected=true]')) return
      if (productionClipboardHasMatrix(event.clipboardData?.getData('text/html') ?? '')) return
      if (event.defaultPrevented || latest.current.busy || document.querySelector('[role="dialog"], [role="listbox"], [role="menu"]') || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || target instanceof HTMLInputElement && target.type !== 'file' || target instanceof HTMLElement && target.isContentEditable) return
      const cell = locate()
      if (!cell) return
      const files = productionClipboardFiles(event.clipboardData)
      if (!files.length) return
      const field = cell.dataset.productionField!
      const record = latest.current.records.find((item) => item.id === cell.closest<HTMLElement>('[data-production-record]')?.dataset.productionRecord)
      if (!record) return
      const slot = productionTableUploadSlot(field, record, latest.current.access)
      if (!slot) return
      event.preventDefault(); event.stopPropagation()
      latest.current.attachments.stage(record, field, productionFieldById.get(field)?.label ?? field, slot, files)
    }
    document.addEventListener('pointerover', point)
    document.addEventListener('pointermove', point)
    document.addEventListener('pointerout', leave)
    document.addEventListener('paste', paste, true)
    document.addEventListener('scroll', clear, true)
    window.addEventListener('blur', blur)
    return () => { clear(); document.removeEventListener('pointerover', point); document.removeEventListener('pointermove', point); document.removeEventListener('pointerout', leave); document.removeEventListener('paste', paste, true); document.removeEventListener('scroll', clear, true); window.removeEventListener('blur', blur) }
  }, [table])
}
