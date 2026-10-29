import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import type { ProductionListRecord } from './productionWorkspaceTypes'
import { productionFieldValue } from './productionWorkspaceTypes'

export type ProductionCellRange = { anchor: { row: string; field: string }; focus: { row: string; field: string } }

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

export function productionRangeText(range: ProductionCellRange | null, rows: ProductionListRecord[], fields: string[]) {
  if (!range) return ''
  const rowA = rows.findIndex((item) => item.id === range.anchor.row)
  const rowB = rows.findIndex((item) => item.id === range.focus.row)
  const fieldA = fields.indexOf(range.anchor.field)
  const fieldB = fields.indexOf(range.focus.field)
  if (rowA < 0 || rowB < 0 || fieldA < 0 || fieldB < 0) return ''
  const [rowStart, rowEnd] = indexRange(rowA, rowB)
  const [fieldStart, fieldEnd] = indexRange(fieldA, fieldB)
  return rows.slice(rowStart, rowEnd + 1).map((record) => fields.slice(fieldStart, fieldEnd + 1).map((field) => {
    const value = productionFieldValue(field, record)
    return /[\t\r\n"]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
  }).join('\t')).join('\n')
}

/** HTML clipboard payload understood by Excel, with attachment cells represented by images. */
export function productionRangeHtml(range: ProductionCellRange | null, rows: ProductionListRecord[], fields: string[], origin = '') {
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
    return `<td>${escapeHtml(productionFieldValue(field, record)).replace(/\r?\n/g, '<br>')}</td>`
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
export async function productionRangeHtmlWithEmbeddedImages(range: ProductionCellRange | null, rows: ProductionListRecord[], fields: string[], origin = '') {
  const html = productionRangeHtml(range, rows, fields, origin)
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

export function useProductionCellSelection(rows: ProductionListRecord[], fields: string[], rowSelection?: { ids: ReadonlySet<string>; clear: () => void }) {
  const [range, setRange] = useState<ProductionCellRange | null>(null)
  const [focusedCell, setFocusedCell] = useState<{ row: string; field: string } | null>(null)
  const dragging = useRef(false)
  useEffect(() => { setRange((current) => current && rows.some((row) => row.id === current.anchor.row) ? current : null) }, [rows])
  useEffect(() => {
    if (focusedCell && (!rows.some((row) => row.id === focusedCell.row) || !fields.includes(focusedCell.field))) setFocusedCell(null)
  }, [focusedCell, rows, fields])
  useEffect(() => {
    const clearOutsideCell = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Element && target.closest('[data-production-field]')) return
      setFocusedCell(null)
    }
    document.addEventListener('pointerdown', clearOutsideCell, true)
    return () => document.removeEventListener('pointerdown', clearOutsideCell, true)
  }, [])
  useEffect(() => {
    const stop = () => { dragging.current = false }
    window.addEventListener('pointerup', stop)
    return () => window.removeEventListener('pointerup', stop)
  }, [])
  const selectCell = useCallback((row: string, field: string, extend = false) => {
    setRange((current) => extend && current ? { anchor: current.anchor, focus: { row, field } } : { anchor: { row, field }, focus: { row, field } })
  }, [])
  const onCellPointerDown = useCallback((event: ReactPointerEvent<HTMLElement>, row: string, field: string) => {
    if (event.button !== 0) return
    setFocusedCell({ row, field })
    const target = event.target as HTMLElement
    if (event.currentTarget.dataset.productionReadonly !== 'true' && !cellInProductionRange(range, row, field, rows, fields) && !rowSelection?.ids.has(row)) {
      setRange(null)
      rowSelection?.clear()
    }
    if (target.closest('button,input,textarea,select,a')) return
    event.preventDefault()
    dragging.current = true
    selectCell(row, field, event.shiftKey)
  }, [selectCell, range, rows, fields, rowSelection])
  const onCellPointerEnter = useCallback((row: string, field: string) => { if (dragging.current) selectCell(row, field, true) }, [selectCell])
  const selectColumn = useCallback((field: string) => { setFocusedCell(null); if (rows.length) setRange({ anchor: { row: rows[0].id, field }, focus: { row: rows[rows.length - 1].id, field } }) }, [rows])
  const clear = useCallback(() => { dragging.current = false; setRange(null); setFocusedCell(null) }, [])
  const onCopy = useCallback((event: ClipboardEvent<HTMLElement>) => {
    if (!range) return
    const text = productionRangeText(range, rows, fields)
    if (!text) return
    event.preventDefault()
    event.clipboardData.setData('text/plain', text)
    const html = productionRangeHtml(range, rows, fields, window.location.origin)
    if (html) event.clipboardData.setData('text/html', html)
    if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
      void productionRangeHtmlWithEmbeddedImages(range, rows, fields, window.location.origin).then((embedded) => navigator.clipboard.write([
        new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([embedded], { type: 'text/html' }) }),
      ])).catch(() => undefined)
    }
  }, [range, rows, fields])
  const isSelected = useCallback((row: string, field: string) => cellInProductionRange(range, row, field, rows, fields), [range, rows, fields])
  return useMemo(() => ({ range, focusedCell, isSelected, onCellPointerDown, onCellPointerEnter, onCopy, selectColumn, clear }), [range, focusedCell, isSelected, onCellPointerDown, onCellPointerEnter, onCopy, selectColumn, clear])
}
