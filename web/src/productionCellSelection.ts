import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { productionTableKeyDown } from './productionTableKeyboard'
import { useProductionSelectionAutoscroll } from './useProductionSelectionAutoscroll'
import type { ProductionListRecord } from './productionWorkspaceTypes'
import { productionCellDisplayValue } from './productionSkuDisplay'
import { useProductionCellPaste, type ProductionClipboardOptions } from './useProductionCellPaste'
import { productionClipboardAnchor, productionClipboardCell } from './productionClipboardTarget'
import { useProductionCellClear } from './useProductionCellClear'
import { openProductionCell, typeIntoProductionCell } from './productionCellActivation'
import { productionClipboardCopyWarning, productionClipboardHtmlCell } from './productionClipboardHtml'
import { revealProductionCell } from './productionCellViewport'
import { productionTableUploadSlot } from './productionTableFieldPolicy'

export type ProductionCellRange = { anchor: { row: string; field: string }; focus: { row: string; field: string } }
type CellValue = (field: string, record: ProductionListRecord) => string
type ClipboardOptions = ProductionClipboardOptions

function indexRange(a: number, b: number) {
  return [Math.min(a, b), Math.max(a, b)] as const
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character] ?? character))
}

function imageUrls(field: string, record: ProductionListRecord) {
  if (field === 'image') return record.productImages?.map((file) => file.url).filter(Boolean) ?? (record.image ? [record.image] : [])
  if (field === 'customerLogos' || field === 'dxfFiles' || field === 'packagingImages' || field === 'cadImages') {
    return record[field]?.map((file) => file.url).filter(Boolean) ?? []
  }
  return []
}

export function cellInProductionRange(range: ProductionCellRange | null, row: string, field: string, rows: ProductionListRecord[], fields: string[]) {
  if (!range) return false
  const rowA = rows.findIndex((item) => item.id === range.anchor.row)
  const rowB = rows.findIndex((item) => item.id === range.focus.row)
  const fieldA = fields.indexOf(range.anchor.field)
  const fieldB = fields.indexOf(range.focus.field)
  const rowIndex = rows.findIndex((item) => item.id === row)
  const fieldIndex = fields.indexOf(field)
  if (rowA < 0 || rowB < 0 || fieldA < 0 || fieldB < 0 || rowIndex < 0 || fieldIndex < 0) return false
  const [rowStart, rowEnd] = indexRange(rowA, rowB)
  const [fieldStart, fieldEnd] = indexRange(fieldA, fieldB)
  return rowIndex >= rowStart && rowIndex <= rowEnd && fieldIndex >= fieldStart && fieldIndex <= fieldEnd
}

export function productionRangeText(range: ProductionCellRange | null, rows: ProductionListRecord[], fields: string[], readValue: CellValue = productionCellDisplayValue) {
  if (!range) return ''
  const rowA = rows.findIndex((item) => item.id === range.anchor.row)
  const rowB = rows.findIndex((item) => item.id === range.focus.row)
  const fieldA = fields.indexOf(range.anchor.field)
  const fieldB = fields.indexOf(range.focus.field)
  if (rowA < 0 || rowB < 0 || fieldA < 0 || fieldB < 0) return ''
  const [rowStart, rowEnd] = indexRange(rowA, rowB)
  const [fieldStart, fieldEnd] = indexRange(fieldA, fieldB)
  return rows.slice(rowStart, rowEnd + 1).map((record) => fields.slice(fieldStart, fieldEnd + 1).map((field) => {
    const value = readValue(field, record)
    return /[\t\r\n"]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
  }).join('\t')).join('\n')
}

/** HTML clipboard payload understood by Excel, with attachment cells represented by images. */
export function productionRangeHtml(range: ProductionCellRange | null, rows: ProductionListRecord[], fields: string[], origin = '', readValue: CellValue = productionCellDisplayValue) {
  if (!range) return ''
  const rowA = rows.findIndex((item) => item.id === range.anchor.row)
  const rowB = rows.findIndex((item) => item.id === range.focus.row)
  const fieldA = fields.indexOf(range.anchor.field)
  const fieldB = fields.indexOf(range.focus.field)
  if (rowA < 0 || rowB < 0 || fieldA < 0 || fieldB < 0) return ''
  const [rowStart, rowEnd] = indexRange(rowA, rowB)
  const [fieldStart, fieldEnd] = indexRange(fieldA, fieldB)
  const base = origin.replace(/\/$/, '')
  const absoluteUrl = (url: string) => /^https?:\/\//i.test(url) ? url : `${base}${url.startsWith('/') ? url : `/${url}`}`
  const cells = rows.slice(rowStart, rowEnd + 1).map((record) => `<tr>${fields.slice(fieldStart, fieldEnd + 1).map((field) => {
    const urls = imageUrls(field, record)
    if (urls.length) return `<td>${urls.map((url) => `<img src="${escapeHtml(absoluteUrl(url))}" alt="" style="max-width:96px;max-height:96px">`).join('')}</td>`
    return productionClipboardHtmlCell(field, readValue(field, record))
  }).join('')}</tr>`).join('')
  return `<html><body><table>${cells}</table></body></html>`
}

async function blobDataUrl(blob: Blob) {
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error ?? new Error('读取图片失败'))
    reader.readAsDataURL(blob)
  })
}

/** Prefer embedded image bytes so Excel does not need the browser's login cookie. */
export async function productionRangeHtmlWithEmbeddedImages(range: ProductionCellRange | null, rows: ProductionListRecord[], fields: string[], origin = '', readValue: CellValue = productionCellDisplayValue) {
  const html = productionRangeHtml(range, rows, fields, origin, readValue)
  if (!html || !range) return html
  const rowA = rows.findIndex((item) => item.id === range.anchor.row)
  const rowB = rows.findIndex((item) => item.id === range.focus.row)
  const fieldA = fields.indexOf(range.anchor.field)
  const fieldB = fields.indexOf(range.focus.field)
  if (rowA < 0 || rowB < 0 || fieldA < 0 || fieldB < 0) return html
  const [rowStart, rowEnd] = indexRange(rowA, rowB)
  const [fieldStart, fieldEnd] = indexRange(fieldA, fieldB)
  const base = origin.replace(/\/$/, '')
  const absoluteUrl = (url: string) => /^https?:\/\//i.test(url) ? url : `${base}${url.startsWith('/') ? url : `/${url}`}`
  const urls = [...new Set(rows.slice(rowStart, rowEnd + 1).flatMap((record) => fields.slice(fieldStart, fieldEnd + 1).flatMap((field) => imageUrls(field, record))))]
  const replacements = await Promise.all(urls.map(async (url) => {
    try {
      const response = await fetch(absoluteUrl(url), { credentials: 'include' })
      if (!response.ok) return null
      return { source: escapeHtml(absoluteUrl(url)), data: await blobDataUrl(await response.blob()) }
    } catch { return null }
  }))
  return replacements.reduce((result, item) => item ? result.replaceAll(`src="${item.source}"`, `src="${item.data}"`) : result, html)
}

export function useProductionCellSelection(rows: ProductionListRecord[], fields: string[], rowSelection?: { ids: ReadonlySet<string>; clear: () => void }, clipboard?: ClipboardOptions) {
  const [range, setRange] = useState<ProductionCellRange | null>(null)
  const [focusedCell, setFocusedCell] = useState<{ row: string; field: string } | null>(null)
  const attachmentEditing = clipboard?.editing.attachments
  const attachmentKey = attachmentEditing?.editingKey
  useEffect(() => {
    if (attachmentKey && (!focusedCell || attachmentKey !== focusedCell.row + ':' + focusedCell.field || range && (range.anchor.row !== range.focus.row || range.anchor.field !== range.focus.field))) attachmentEditing?.setEditingKey(null)
  }, [attachmentKey, attachmentEditing, focusedCell, range])
  const dragging = useRef(false)
  const dragOrigin = useRef<{ row: string; field: string } | null>(null)
  const suppressClick = useRef(false)
  const startAutoscroll = useProductionSelectionAutoscroll(dragging, (row, field) => {
    const anchor = dragOrigin.current
    if (!anchor) return
    suppressClick.current = true
    rowSelection?.clear()
    setRange({ anchor, focus: { row, field } })
  })
  useEffect(() => { setRange((current) => current && rows.some((row) => row.id === current.anchor.row) ? current : null) }, [rows])
  useEffect(() => {
    if (focusedCell && (!rows.some((row) => row.id === focusedCell.row) || !fields.includes(focusedCell.field))) setFocusedCell(null)
  }, [focusedCell, rows, fields])
  useEffect(() => {
    const clearOutsideCell = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Element && target.closest('[data-production-field]')) return
      if (target instanceof Element && target.closest('[data-production-paste-preview]')) return
      setFocusedCell(null)
    }
    document.addEventListener('pointerdown', clearOutsideCell, true)
    return () => document.removeEventListener('pointerdown', clearOutsideCell, true)
  }, [])
  useEffect(() => {
    const stop = () => { dragging.current = false; dragOrigin.current = null }
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
    window.addEventListener('blur', stop)
    return () => { window.removeEventListener('pointerup', stop); window.removeEventListener('pointercancel', stop); window.removeEventListener('blur', stop) }
  }, [])
  const selectCell = useCallback((row: string, field: string, extend = false) => {
    setRange((current) => extend && current ? { anchor: current.anchor, focus: { row, field } } : { anchor: { row, field }, focus: { row, field } })
  }, [])
  const onCellPointerDown = useCallback((event: ReactPointerEvent<HTMLElement>, row: string, field: string) => {
    if (event.button !== 0) return
    suppressClick.current = false
    clipboard?.editing.attachments.setEditingKey(null)
    setFocusedCell({ row, field })
    const target = event.target as HTMLElement
    if (target.closest('[data-production-readonly-viewer]')) return
    if (!event.shiftKey && event.currentTarget.dataset.productionReadonly !== 'true' && !cellInProductionRange(range, row, field, rows, fields) && !rowSelection?.ids.has(row)) {
      setRange(null)
      rowSelection?.clear()
    }
    const control = target.closest('button,input,textarea,select,a,[role="combobox"]')
    const editTrigger = target.closest('[data-production-edit-trigger]')
    if (control && !editTrigger) return
    if (!event.shiftKey && event.currentTarget.dataset.productionReadonly === 'true' && target.closest('[data-production-readonly-text]')) {
      dragging.current = false
      dragOrigin.current = null
      rowSelection?.clear()
      selectCell(row, field)
      return
    }
    dragging.current = true
    startAutoscroll(event)
    dragOrigin.current = event.shiftKey && range ? range.anchor : { row, field }
    if (editTrigger && !event.shiftKey) return
    window.getSelection()?.removeAllRanges()
    event.preventDefault()
    event.currentTarget.focus({ preventScroll: true })
    rowSelection?.clear()
    suppressClick.current = Boolean(editTrigger)
    selectCell(row, field, event.shiftKey)
  }, [selectCell, range, rows, fields, rowSelection, startAutoscroll, clipboard])
  const onCellPointerEnter = useCallback((row: string, field: string) => {
    const anchor = dragOrigin.current
    if (!dragging.current || !anchor || anchor.row === row && anchor.field === field) return
    suppressClick.current = true
    rowSelection?.clear()
    setRange({ anchor, focus: { row, field } })
  }, [rowSelection])
  const onClickCapture = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    if (!suppressClick.current) {
      const target = event.target
      if (target instanceof HTMLElement && !target.closest('button,a,input,textarea,select,[role=combobox],[contenteditable=true]') && window.getSelection()?.isCollapsed !== false) {
        const cell = target.closest<HTMLElement>('td[data-production-field]')
        if (cell) revealProductionCell(cell)
      }
      return
    }
    suppressClick.current = false
    event.preventDefault()
    event.stopPropagation()
  }, [])
  const onDoubleClick = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    if (!(event.target instanceof HTMLElement) || event.target.closest('button,a,input,textarea,select,[role=combobox],[contenteditable=true]')) return
    const cell = event.target.closest<HTMLElement>('td[data-production-field]')
    if (cell && event.currentTarget.contains(cell)) {
      const point = productionClipboardAnchor(cell)
      const record = rows.find((row) => row.id === point?.row)
      if (point && record && clipboard && productionTableUploadSlot(point.field, record, clipboard.access)) {
        if (clipboard.editing.batchSaving || clipboard.editing.saving) return
        selectCell(point.row, point.field)
        setFocusedCell(point)
        clipboard.editing.attachments.setEditingKey(point.row + ':' + point.field)
        cell.focus({ preventScroll: true })
      } else openProductionCell(cell)
      event.preventDefault(); event.stopPropagation()
    }
  }, [rows, clipboard, selectCell])
  const onCompositionStartCapture = useCallback((event: React.CompositionEvent<HTMLElement>) => {
    if (!clipboard || clipboard.editing.batchSaving || clipboard.editing.saving || !(event.target instanceof HTMLElement) || event.target.closest('input,textarea,select,[contenteditable=true]')) return
    const point = productionClipboardAnchor(productionClipboardCell(event.currentTarget, event.target))
    if (point) typeIntoProductionCell(point.row, point.field, '', rows, clipboard.access, clipboard.editing)
  }, [clipboard, rows])
  const selectColumn = useCallback((field: string) => { setFocusedCell(null); if (rows.length) setRange({ anchor: { row: rows[0].id, field }, focus: { row: rows[rows.length - 1].id, field } }) }, [rows])
  const clear = useCallback(() => { dragging.current = false; dragOrigin.current = null; suppressClick.current = false; setRange(null); setFocusedCell(null) }, [])
  const onCopy = useCallback((event: ClipboardEvent<HTMLElement>) => {
    const target = event.target
    const sink = target instanceof HTMLElement && target.hasAttribute('data-production-input-sink')
    if (target instanceof HTMLTextAreaElement && target.closest('[data-production-readonly-viewer]') && target.selectionStart === target.selectionEnd) {
      event.preventDefault()
      event.clipboardData.setData('text/plain', target.value)
      clipboard?.notify('success', '已复制', '当前单元格内容已复制到剪贴板。', 1800)
      return
    }
    if (target instanceof HTMLInputElement && target.type === 'number') {
      event.preventDefault()
      event.clipboardData.setData('text/plain', target.value)
      clipboard?.notify('success', '已复制', '当前数字已复制到剪贴板。', 1800)
      return
    }
    if (!sink && (target instanceof HTMLInputElement && target.type !== 'checkbox' || target instanceof HTMLTextAreaElement)) {
      if (target.selectionStart !== null && target.selectionEnd !== null && target.selectionStart !== target.selectionEnd) clipboard?.notify('success', '已复制', '所选文字已复制到剪贴板。', 1800)
      return
    }
    if (!sink && target instanceof Element && target.closest('input:not([type="checkbox"]),textarea,select,[contenteditable="true"]')) return
    const textSelection = window.getSelection()
    if (textSelection && !textSelection.isCollapsed && textSelection.toString() && event.currentTarget.contains(textSelection.anchorNode) && event.currentTarget.contains(textSelection.focusNode)) return
    const cellAnchor = target instanceof Element && target.closest('[role="combobox"],input[type="checkbox"]') ? productionClipboardAnchor(productionClipboardCell(event.currentTarget, target)) : null
    const fallbackAnchor = productionClipboardAnchor(productionClipboardCell(event.currentTarget, target))
    const source = cellAnchor ? { anchor: cellAnchor, focus: cellAnchor } : range ?? (fallbackAnchor ? { anchor: fallbackAnchor, focus: fallbackAnchor } : null)
    if (!source) return
    const readValue: CellValue = (field, record) => {
      const draft = clipboard?.editing.drafts[record.id + ':' + field]
      return draft ? draft.editor.optionLabels?.[draft.value] ?? draft.value : productionCellDisplayValue(field, record)
    }
    const text = productionRangeText(source, rows, fields, readValue)
    event.preventDefault()
    event.clipboardData.setData('text/plain', text)
    const html = productionRangeHtml(source, rows, fields, window.location.origin, readValue)
    if (html) event.clipboardData.setData('text/html', html)
    if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
      void productionRangeHtmlWithEmbeddedImages(source, rows, fields, window.location.origin, readValue).then((embedded) => navigator.clipboard.write([
        new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([embedded], { type: 'text/html' }) }),
      ])).catch(() => undefined)
    }
    const warning = productionClipboardCopyWarning(text)
    clipboard?.notify('success', '已复制', warning ?? '所选单元格内容已复制到剪贴板。', warning ? 8000 : 1800)
  }, [range, rows, fields, clipboard])
  const paste = useProductionCellPaste(rows, fields, range, focusedCell, clipboard, (next, active = next.anchor) => { setRange(next); setFocusedCell(active) })
  const onPaste = paste.onPaste
  const selectedRange = useMemo(() => {
    if (!range) return null
    const rowA = rows.findIndex((row) => row.id === range.anchor.row)
    const rowB = rows.findIndex((row) => row.id === range.focus.row)
    const fieldA = fields.indexOf(range.anchor.field)
    const fieldB = fields.indexOf(range.focus.field)
    if ([rowA, rowB, fieldA, fieldB].some((index) => index < 0)) return null
    return {
      rows: new Set(rows.slice(Math.min(rowA, rowB), Math.max(rowA, rowB) + 1).map((row) => row.id)),
      fields: new Set(fields.slice(Math.min(fieldA, fieldB), Math.max(fieldA, fieldB) + 1)),
    }
  }, [range, rows, fields])
  const isSelected = useCallback((row: string, field: string) => Boolean(selectedRange?.rows.has(row) && selectedRange.fields.has(field)), [selectedRange])
  const clearing = useProductionCellClear(rows, fields, range, clipboard)
  const onKeyDownCapture = useCallback((event: KeyboardEvent<HTMLElement>) => {
    if (!clipboard) return
    productionTableKeyDown(event, rows, fields, clipboard.access, clipboard.editing, (point, extend) => { rowSelection?.clear(); setFocusedCell(point); selectCell(point.row, point.field, extend) }, (title) => clipboard.notify('success', title, '修改仍需点击保存后提交。', 1800), (point) => { void clearing.clearCells(point) }, paste.fillDown)
  }, [clipboard, rows, fields, rowSelection, selectCell, clearing, paste.fillDown])
  return useMemo(() => ({ range, focusedCell, isSelected, onCellPointerDown, onCellPointerEnter, onClickCapture, onDoubleClick, onCompositionStartCapture, onCopy, onPaste, paste, clearing, onKeyDownCapture, selectColumn, clear }), [range, focusedCell, isSelected, onCellPointerDown, onCellPointerEnter, onClickCapture, onDoubleClick, onCompositionStartCapture, onCopy, onPaste, paste, clearing, onKeyDownCapture, selectColumn, clear])
}
