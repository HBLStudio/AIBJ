import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { productionVisibleRows, productionWindowAllowed, productionWindowItems } from './productionVisibleRows'

/** Only manages DOM lifetime. The owning page still owns all records and drafts. */
export function useProductionVisibleRows(input: {
  records: readonly { id: string }[]
  pageSize: number
  layoutKey: string
  needsCompleteRows: boolean
}) {
  const { records, pageSize, layoutKey, needsCompleteRows } = input
  const bodyRef = useRef<HTMLTableSectionElement>(null)
  const [widths, setWidths] = useState('')
  const [focusedCheckbox, setFocusedCheckbox] = useState<string | null>(null)
  const [interaction, setInteraction] = useState({ focus: false, pointer: false, text: false, print: false })
  const [metrics, setMetrics] = useState({ scrollTop: 0, viewportHeight: 0, revision: 0 })
  const candidate = productionWindowAllowed(records.length, pageSize, false)
  const allowed = productionWindowAllowed(records.length, pageSize, needsCompleteRows || Object.values(interaction).some(Boolean))
  // A new page, row height, column layout or viewport width needs a complete
  // measurement pass, as does returning from a complete-row interaction.
  // Until then render all rows; never guess hidden row heights.
  const measurements = useMemo(() => ({
    records, layoutKey, widths, allowed, heights: new Map<string, number>(), ready: false,
  }), [records, layoutKey, widths, allowed])

  useLayoutEffect(() => {
    // Full rows are already required by the owning page or native interaction.
    // Do not scan them or rebuild measurement subscriptions on each keystroke.
    if (!allowed) return
    const body = bodyRef.current
    const table = body?.closest('table')
    const scroller = table?.closest<HTMLElement>('[data-workspace-table-scroll]')
    if (!body || !table || !scroller) return
    let frame = 0
    const read = () => {
      frame = 0
      const box = body.getBoundingClientRect()
      const scrollBox = scroller.getBoundingClientRect()
      const pageScroll = scroller.dataset.pageVerticalScroll !== 'false'
      const top = pageScroll ? 0 : scrollBox.top + scroller.clientTop + (table.tHead?.getBoundingClientRect().height ?? 0)
      const bottom = pageScroll ? window.innerHeight : scrollBox.top + scroller.clientTop + scroller.clientHeight
      const scrollTop = Math.max(0, top - box.top)
      const viewportHeight = Math.max(0, bottom - Math.max(top, box.top))
      // The saved field definitions do not contain the current column widths.
      // Observe actual header widths, including same-total-width redistributions.
      setWidths([scroller.clientWidth, ...Array.from(table.tHead?.querySelectorAll('th') ?? [], (cell) => cell.getBoundingClientRect().width)].join(','))
      let changed = false
      for (const row of body.querySelectorAll<HTMLTableRowElement>('tr[data-production-record]')) {
        const id = row.dataset.productionRecord!
        const height = row.getBoundingClientRect().height
        if (height > 0 && measurements.heights.get(id) !== height) {
          measurements.heights.set(id, height)
          changed = true
        }
      }
      measurements.ready = records.every((record) => measurements.heights.has(record.id))
      setMetrics((current) => current.scrollTop === scrollTop && current.viewportHeight === viewportHeight && !changed
        ? current : { scrollTop, viewportHeight, revision: current.revision + (changed ? 1 : 0) })
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(read) }
    read()
    const observer = new ResizeObserver(schedule)
    observer.observe(scroller)
    observer.observe(table)
    if (table.tHead) observer.observe(table.tHead)
    for (const row of body.querySelectorAll('tr[data-production-record]')) observer.observe(row)
    // Capture also covers a future containing scroll surface and mode changes.
    window.addEventListener('scroll', schedule, { passive: true, capture: true })
    window.addEventListener('resize', schedule)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', schedule, true)
      window.removeEventListener('resize', schedule)
    }
  })

  useLayoutEffect(() => {
    if (!candidate) return
    const body = bodyRef.current
    const table = body?.closest('table')
    if (!body || !table) return
    const focus = () => {
      const active = document.activeElement
      const inside = body.contains(active)
      const checkbox = inside ? active?.closest?.<HTMLElement>('[data-production-select]')?.dataset?.productionSelect : null
      setFocusedCheckbox(checkbox ?? null)
      const complete = inside && !checkbox
      setInteraction((current) => current.focus === complete ? current : { ...current, focus: complete })
    }
    const pointerDown = (event: PointerEvent) => {
      if ((event.target as Element)?.closest?.<HTMLElement>('[data-production-select]')?.dataset?.productionSelect) return
      setInteraction((current) => ({ ...current, pointer: true }))
    }
    const selection = () => {
      const selected = window.getSelection()
      const text = Boolean(selected && !selected.isCollapsed && (body.contains(selected.anchorNode) || body.contains(selected.focusNode)))
      setInteraction((current) => current.text === text ? current : { ...current, text })
    }
    const pointerUp = () => { selection(); setInteraction((current) => current.pointer ? { ...current, pointer: false } : current) }
    const print = () => flushSync(() => setInteraction((current) => ({ ...current, print: true })))
    const afterPrint = () => {
      // Print styles may have changed wrapping; remeasure the screen layout.
      setWidths('')
      setInteraction((current) => ({ ...current, print: false }))
    }
    // Native select-all also needs the offscreen DOM before its default action.
    const selectAll = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
        const target = event.target
        if (target instanceof Element && target.closest('input,textarea,select,[contenteditable=true]')) return
        flushSync(() => setInteraction((current) => ({ ...current, text: true })))
      }
    }
    body.addEventListener('focusin', focus)
    body.addEventListener('focusout', focus)
    body.addEventListener('pointerdown', pointerDown, true)
    table.addEventListener('keydown', selectAll, true)
    document.addEventListener('selectionchange', selection)
    window.addEventListener('pointerup', pointerUp)
    window.addEventListener('pointercancel', pointerUp)
    window.addEventListener('blur', pointerUp)
    window.addEventListener('beforeprint', print)
    window.addEventListener('afterprint', afterPrint)
    return () => {
      body.removeEventListener('focusin', focus)
      body.removeEventListener('focusout', focus)
      body.removeEventListener('pointerdown', pointerDown, true)
      table.removeEventListener('keydown', selectAll, true)
      document.removeEventListener('selectionchange', selection)
      window.removeEventListener('pointerup', pointerUp)
      window.removeEventListener('pointercancel', pointerUp)
      window.removeEventListener('blur', pointerUp)
      window.removeEventListener('beforeprint', print)
      window.removeEventListener('afterprint', afterPrint)
    }
  }, [candidate])

  const range = allowed && measurements.ready
    ? productionVisibleRows({ heights: records.map((record) => measurements.heights.get(record.id)!), ...metrics })
    : { start: 0, end: records.length, topPad: 0, bottomPad: 0 }
  return { bodyRef, ...range, items: productionWindowItems(records, range, measurements.heights, focusedCheckbox) }
}
