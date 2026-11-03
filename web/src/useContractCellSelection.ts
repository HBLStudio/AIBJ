import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import type { ContractListRecord } from './contractTypes'
import { contractRangeBounds, contractRangeClipboard, type ContractCellPoint, type ContractCellRange } from './contractTableClipboard'
import { useProductionSelectionAutoscroll } from './useProductionSelectionAutoscroll'

const controls = 'button,a,input,textarea,select,[contenteditable="true"],[role="separator"]'

export function useContractCellSelection(rows: ContractListRecord[], fields: string[], viewport: RefObject<HTMLDivElement | null>, clearRows: () => void) {
  const [range, setRange] = useState<ContractCellRange | null>(null)
  const [message, setMessage] = useState('')
  const dragging = useRef(false)
  const origin = useRef<ContractCellPoint | null>(null)
  const fieldKey = fields.join(',')
  const clear = () => { dragging.current = false; origin.current = null; setRange(null) }
  const startAutoscroll = useProductionSelectionAutoscroll(dragging, (row, field) => {
    if (origin.current) setRange({ anchor: origin.current, focus: { row, field } })
  })
  useEffect(() => { setRange(null); dragging.current = false; origin.current = null }, [rows, fieldKey])
  useEffect(() => {
    const stop = () => { dragging.current = false; origin.current = null }
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && viewport.current?.querySelector('table')?.contains(event.target)) return
      setRange(null); stop()
    }
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
    window.addEventListener('blur', stop)
    document.addEventListener('pointerdown', outside)
    return () => { window.removeEventListener('pointerup', stop); window.removeEventListener('pointercancel', stop); window.removeEventListener('blur', stop); document.removeEventListener('pointerdown', outside) }
  }, [viewport])
  const bounds = contractRangeBounds(range, rows, fields)
  const focusCell = (point: ContractCellPoint, extend = false) => {
    clearRows()
    setRange((current) => ({ anchor: extend && current ? current.anchor : point, focus: point }))
    const row = [...(viewport.current?.querySelectorAll<HTMLElement>('[data-production-record]') ?? [])].find((element) => element.dataset.productionRecord === point.row)
    const cell = [...(row?.querySelectorAll<HTMLElement>('[data-production-field]') ?? [])].find((element) => element.dataset.productionField === point.field)
    cell?.focus({ preventScroll: true })
    if (cell && viewport.current) {
      const scroller = viewport.current
      const rect = cell.getBoundingClientRect()
      const box = scroller.getBoundingClientRect()
      const head = scroller.querySelector('thead')?.getBoundingClientRect()
      const frozen = [...scroller.querySelectorAll<HTMLElement>('thead th')].filter((element) => getComputedStyle(element).left !== 'auto')
      const left = Math.max(box.left, ...frozen.map((element) => element.getBoundingClientRect().right))
      const actionsLeft = scroller.querySelector('[data-production-actions]')?.getBoundingClientRect().left ?? box.right
      if (getComputedStyle(cell).left === 'auto') scroller.scrollLeft += rect.left < left ? rect.left - left : Math.max(0, rect.right - actionsLeft)
      if (rect.top < (head?.bottom ?? box.top)) scroller.scrollTop += rect.top - (head?.bottom ?? box.top)
      if (rect.bottom > box.bottom) scroller.scrollTop += rect.bottom - box.bottom
    }
  }
  const onPointerDown = (event: ReactPointerEvent<HTMLElement>, row: string, field: string) => {
    if (event.button !== 0 || (event.target instanceof Element && event.target.closest(controls))) return
    event.preventDefault()
    window.getSelection()?.removeAllRanges()
    const point = { row, field }
    origin.current = event.shiftKey && range ? range.anchor : point
    dragging.current = true
    startAutoscroll(event)
    focusCell(point, event.shiftKey)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLTableElement>) => {
    if (event.target instanceof Element && event.target.closest(controls)) return
    const cell = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-production-field]') : null
    if (!cell || !rows.length || !fields.length) return
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); clear(); return }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
      event.preventDefault(); event.stopPropagation(); clearRows()
      setRange({ anchor: { row: rows[0].id, field: fields[0] }, focus: { row: rows.at(-1)!.id, field: fields.at(-1)! } }); return
    }
    if (['Backspace', 'Delete', 'Enter', 'F2'].includes(event.key)) { event.preventDefault(); event.stopPropagation(); setMessage('合同表格为只读，不能修改单元格。'); return }
    const point = range?.focus ?? { row: cell.closest<HTMLElement>('[data-production-record]')!.dataset.productionRecord!, field: cell.dataset.productionField! }
    let row = rows.findIndex((record) => record.id === point.row)
    let column = fields.indexOf(point.field)
    if (row < 0 || column < 0) return
    if (event.key === 'ArrowDown') row++
    else if (event.key === 'ArrowUp') row--
    else if (event.key === 'ArrowLeft') column--
    else if (event.key === 'ArrowRight') column++
    else if (event.key === 'Home') { column = 0; if (event.ctrlKey || event.metaKey) row = 0 }
    else if (event.key === 'End') { column = fields.length - 1; if (event.ctrlKey || event.metaKey) row = rows.length - 1 }
    else if (event.key === 'Tab') {
      if (!event.shiftKey && column === fields.length - 1 && row === rows.length - 1 || event.shiftKey && column === 0 && row === 0) return
      column += event.shiftKey ? -1 : 1
      if (column >= fields.length) { column = 0; row++ }
      if (column < 0) { column = fields.length - 1; row-- }
    } else return
    event.preventDefault(); event.stopPropagation()
    focusCell({ row: rows[Math.max(0, Math.min(rows.length - 1, row))].id, field: fields[Math.max(0, Math.min(fields.length - 1, column))] }, event.shiftKey && event.key !== 'Tab')
  }
  return {
    message, clear, range,
    isSelected: (row: number, field: number) => Boolean(bounds && row >= bounds.top && row <= bounds.bottom && field >= bounds.left && field <= bounds.right),
    onPointerDown,
    onPointerEnter: (row: string, field: string) => { if (dragging.current && origin.current) setRange({ anchor: origin.current, focus: { row, field } }) },
    onKeyDown,
    onPaste: (event: ClipboardEvent<HTMLTableElement>) => { event.preventDefault(); setMessage('合同表格为只读，不支持粘贴修改。') },
    onCopy: (event: ClipboardEvent<HTMLTableElement>) => {
      if (event.target instanceof Element && event.target.closest(controls)) return
      const cell = event.target instanceof Element ? event.target.closest<HTMLElement>('td[data-production-field]') : null
      const row = cell?.closest<HTMLElement>('[data-production-record]')?.dataset.productionRecord
      const point = row && cell?.dataset.productionField ? { row, field: cell.dataset.productionField } : null
      const copiedRange = bounds ? range : point ? { anchor: point, focus: point } : null
      if (!contractRangeBounds(copiedRange, rows, fields)) return
      const { text, html } = contractRangeClipboard(copiedRange, rows, fields)
      event.preventDefault(); event.clipboardData.setData('text/plain', text); event.clipboardData.setData('text/html', html)
      setMessage('已复制所选单元格。')
    },
    selectColumn: (field: string) => {
      if (!rows.length) return
      focusCell({ row: rows[0].id, field })
      setRange({ anchor: { row: rows[0].id, field }, focus: { row: rows.at(-1)!.id, field } })
    },
  }
}
