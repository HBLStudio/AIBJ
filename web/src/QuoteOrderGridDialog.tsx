import { useCallback, useContext, useEffect, useRef, useState, type ClipboardEvent } from 'react'
import { Plus, Send, Trash2, X } from 'lucide-react'
import { MATERIAL_OPTIONS, STYLE_OPTIONS, type ImportedProduct } from './quoteImport'
import { UiButton } from './UiButton'
import { FieldSelect } from './FieldSelect'
import { fillQuoteGridDown, parseQuoteGridClipboard, pasteQuoteGridCells, quoteGridClipboardHasHeaders, quoteGridColumns, resolveQuoteGridHeader, type QuoteGridField, type QuoteGridRow } from './quoteGridModel'
import { clipboardImageFilesByCell, parseClipboardHtmlTable } from './clipboardImageGrid'
import { QuoteCreationFeedback } from './QuoteCreationFeedback'
import { QuoteGridImageCell } from './QuoteGridImageCell'
import type { QuoteCreationSubmit, QuoteCreationResult } from './quoteCreationResult'
import { GridExitConfirmation } from './GridExitConfirmation'
import { quoteGridExitSummary } from './gridExitSummary'
import { useNewQuoteDialogFocus } from './useNewQuoteDialogFocus'
import { QUOTE_CAD_UPLOAD_FORBIDDEN, QuoteCadUploadPermission } from './quoteCadUploadPermission'
import { IMAGE_FILE_UNREADABLE_IGNORED_MESSAGE, IMAGE_FILE_UNREADABLE_MESSAGE, snapshotLocalFile } from './quoteProductImages'

const blank = (): QuoteGridRow => ({ id: crypto.randomUUID(), images: [], productionRequirement: '', material: '', style: '', customer: '', sku: '', source: 'image', files: [] })
const columnWidths: Record<QuoteGridField, number> = { sku: 200, productionRequirement: 310, material: 170, style: 170, customer: 210, supplierNote: 280 }
const columns = quoteGridColumns.map((column) => ({ ...column, width: columnWidths[column.key] }))
type Position = { row: number; column: number }
type FillRange = Position & { endRow: number }

export function QuoteOrderGridDialog({ onClose, onSubmit }: { onClose: () => void; onSubmit: QuoteCreationSubmit }) {
  const canUploadCad = useContext(QuoteCadUploadPermission)
  const imageSlots = canUploadCad ? ['images', 'cadImages'] as const : ['images'] as const
  const [rows, setRows] = useState<QuoteGridRow[]>([blank()])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<QuoteCreationResult | null>(null)
  const pending = useRef(false)
  const rowsRef = useRef(rows)
  rowsRef.current = rows
  useEffect(() => () => {
    for (const url of new Set(rowsRef.current.flatMap((row) => [...row.images, ...(row.cadImages ?? [])].map((image) => image.url)))) {
      if (url.startsWith('blob:')) URL.revokeObjectURL(url)
    }
  }, [])
  const [rowCount, setRowCount] = useState('1')
  const [rowHeight, setRowHeight] = useState(41)
  const [rowHeightInput, setRowHeightInput] = useState('41')
  const [selected, setSelected] = useState<Position>({ row: 0, column: 0 })
  const [fillPreview, setFillPreview] = useState<FillRange | null>(null)
  const dragging = useRef<FillRange | null>(null)
  const table = useRef<HTMLTableElement>(null)
  const filesRef = useRef<HTMLInputElement>(null)
  const dialogRef = useRef<HTMLElement>(null)
  const [exitOpen, setExitOpen] = useState(false)
  const exitSummary = quoteGridExitSummary(rows)
  const requestClose = () => {
    if (pending.current) return
    if (exitSummary.rowCount) setExitOpen(true)
    else onClose()
  }
  useNewQuoteDialogFocus(dialogRef, busy || exitOpen, requestClose)

  const applyRowHeight = (height: number) => {
    setRowHeight(height)
    setRowHeightInput(String(height))
  }
  const updateRowHeightInput = (value: string) => {
    setRowHeightInput(value)
    const parsed = Number(value)
    if (/^\d+$/.test(value) && Number.isInteger(parsed) && parsed >= 41 && parsed <= 200) setRowHeight(parsed)
  }
  const normalizeRowHeightInput = () => {
    const parsed = Number(rowHeightInput)
    if (!/^\d+$/.test(rowHeightInput) || !Number.isInteger(parsed) || parsed < 41 || parsed > 200) setRowHeightInput(String(rowHeight))
  }

  const fill = useCallback((sourceRow: number, endRow: number, column: number) => {
    setRows((current) => fillQuoteGridDown(current, sourceRow, endRow, column))
  }, [])

  useEffect(() => {
    const move = (event: PointerEvent) => {
      const range = dragging.current
      if (!range) return
      const cell = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-grid-row]')
      if (!cell || !table.current?.contains(cell) || Number(cell.dataset.gridColumn) !== range.column) return
      range.endRow = Math.max(range.row, Number(cell.dataset.gridRow))
      setFillPreview({ ...range })
      cell.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    const finish = () => {
      const range = dragging.current
      dragging.current = null
      setFillPreview(null)
      if (range && !busy) fill(range.row, range.endRow, range.column)
    }
    const cancel = () => { dragging.current = null; setFillPreview(null) }
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') cancel() }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', key)
    }
  }, [busy, fill])

  const cellProps = (row: number, column: number) => ({
    'data-grid-row': row, 'data-grid-column': column, tabIndex: 0,
    onFocus: () => setSelected({ row, column }),
    onPointerDown: () => setSelected({ row, column }),
    onKeyDown: (event: React.KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'd' && row > 0 && !busy) {
        event.preventDefault(); fill(row - 1, row, column)
      }
    },
    className: `relative border-b border-r border-border-subtle p-0 align-middle outline-none ${
      fillPreview && fillPreview.column === column && row >= fillPreview.row && row <= fillPreview.endRow ? 'bg-brand-surface ring-1 ring-inset ring-brand' :
      selected.row === row && selected.column === column ? 'ring-1 ring-inset ring-brand' : ''}`,
  })
  const handle = (row: number, column: number, label: string) => selected.row === row && selected.column === column && !busy && (
    <button type="button" aria-label={`向下填充第${row + 1}行 ${label}`} title="拖住小方块向下填充；双击填充到最后一行"
      className="absolute -bottom-0.5 -right-0.5 z-10 h-3 w-3 cursor-crosshair border-2 border-white bg-brand"
      onPointerDown={(event) => {
        event.preventDefault(); event.stopPropagation()
        dragging.current = { row, column, endRow: row }; setFillPreview({ ...dragging.current })
      }}
      onDoubleClick={() => fill(row, rows.length - 1, column)} />
  )

  const addFiles = async (index: number, files: File[], slot: 'images' | 'cadImages' = 'images') => {
    if (slot === 'cadImages' && !canUploadCad) { setError(QUOTE_CAD_UPLOAD_FORBIDDEN); return }
    const images = files.filter((file) => file.type.startsWith('image/'))
    const label = slot === 'cadImages' ? 'CAD图' : '产品图片'
    const remaining = Math.max(0, 10 - (rowsRef.current[index]?.[slot]?.length ?? 0))
    const baseError = images.length !== files.length ? `${label}仅支持图片文件。` : images.length > remaining ? `${label}最多 10 张，已忽略多余图片。` : ''
    if (!images.length) { setError(baseError); return }
    const toSnapshot = images.slice(0, remaining)
    const snapped = (await Promise.all(toSnapshot.map(async (file) => {
      try { return await snapshotLocalFile(file) }
      catch { return null }
    }))).filter((file): file is File => Boolean(file))
    const hasUnreadable = snapped.length < toSnapshot.length
    setError([baseError, hasUnreadable ? (snapped.length ? IMAGE_FILE_UNREADABLE_IGNORED_MESSAGE : IMAGE_FILE_UNREADABLE_MESSAGE) : ''].filter(Boolean).join(' '))
    if (!snapped.length) return
    setRows((current) => {
      const row = current[index]
      if (!row) return current
      const accepted = snapped.slice(0, Math.max(0, 10 - (row[slot]?.length ?? 0)))
      if (!accepted.length) return current
      const newImages = accepted.map((file) => ({ id: crypto.randomUUID(), name: file.name, url: URL.createObjectURL(file), file }))
      const updated = { ...row, ...(slot === 'images' ? { files: [...row.files, ...accepted] } : {}), [slot]: [...(row[slot] ?? []), ...newImages] }
      return current.map((item, rowIndex) => rowIndex === index ? updated : item)
    })
  }
  const removeImage = (rowIndex: number, imageId: string, slot: 'images' | 'cadImages' = 'images') => {
    setRows((current) => current.map((row, index) => {
      if (index !== rowIndex) return row
      const images = row[slot] ?? []
      const imageIndex = images.findIndex((image) => image.id === imageId)
      if (imageIndex < 0) return row
      const image = images[imageIndex]
      const shared = current.some((candidate, candidateIndex) => [...candidate.images, ...(candidate.cadImages ?? [])].some((candidateImage) => candidateImage.url === image.url && (candidateIndex !== rowIndex || candidateImage !== image)))
      if (!shared && image.url.startsWith('blob:')) URL.revokeObjectURL(image.url)
      return {
        ...row,
        ...(slot === 'images' ? { files: row.files.filter((_, fileIndex) => fileIndex !== imageIndex) } : {}),
        [slot]: images.filter((_, currentImageIndex) => currentImageIndex !== imageIndex),
      }
    }))
    setError('')
  }
  const appendFiles = (current: QuoteGridRow[], index: number, files: File[], slot: 'images' | 'cadImages') => {
    const row = current[index]
    if (!row || !files.length) return current
    const accepted = files.slice(0, Math.max(0, 10 - (row[slot]?.length ?? 0)))
    if (!accepted.length) return current
    const newImages = accepted.map((file, imageIndex) => ({ id: `${row.id}-${Date.now()}-${row.files.length + imageIndex}`, name: file.name, url: URL.createObjectURL(file), file }))
    return current.map((item, rowIndex) => rowIndex === index
      ? { ...item, ...(slot === 'images' ? { files: [...item.files, ...accepted] } : {}), [slot]: [...(item[slot] ?? []), ...newImages] }
      : item)
  }
  const update = (index: number, key: keyof ImportedProduct, value: string) => setRows((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, [key]: value } : row))
  const paste = (event: ClipboardEvent<HTMLDivElement>) => {
    if (pending.current) { event.preventDefault(); return }
    const imageCell = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>('[data-image-row]') : null
    const text = event.clipboardData.getData('text/plain')
    const html = event.clipboardData.getData('text/html')
    const targetCell = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>('[data-cell]') : null
    const start = targetCell ? Number(targetCell.dataset.cell ?? '0') : 0
    const startRow = imageCell ? Number(imageCell.dataset.imageRow ?? 0) : Math.floor(start / columns.length)
    const startColumn = imageCell ? columns.length + (imageCell.dataset.imageSlot === 'cadImages' ? 1 : 0) : start % columns.length
    const htmlTable = parseClipboardHtmlTable(html)
    // Excel's text flavor preserves the selected cell range more reliably than its
    // HTML flavor when the range also contains floating images.
    const cells = /\t|\r?\n/.test(text)
      ? parseQuoteGridClipboard(text)
      : htmlTable
        ? htmlTable.cells
        : text ? parseQuoteGridClipboard(text) : []
    const sourceRows = cells.length || 1
    const sourceColumns = cells.reduce((max, row) => Math.max(max, row.length), 0) || 1
    const rawImageRows = clipboardImageFilesByCell(event.clipboardData, htmlTable, sourceRows, sourceColumns)
    const hasHeaders = quoteGridClipboardHasHeaders(cells)
    const imageRows = hasHeaders ? rawImageRows.slice(1) : rawImageRows
    const hasImages = imageRows.some((row) => row.some((files) => files.length > 0))
    if (!cells.length && !hasImages) return
    const singleSelectPaste = cells.length === 1 && cells[0].length === 1 && (columns[startColumn]?.key === 'material' || columns[startColumn]?.key === 'style')
    if (cells.length === 1 && cells[0].length === 1 && !singleSelectPaste && !hasImages) return
    event.preventDefault()
    const imageField = (column: number) => hasHeaders ? resolveQuoteGridHeader(cells[0][column] ?? '')
      : startColumn + column === columns.length + 1 ? 'cadImages' : 'productImages'
    if (!canUploadCad && imageRows.some((line) => line.some((files, column) => files.length && imageField(column) === 'cadImages'))) {
      setError(QUOTE_CAD_UPLOAD_FORBIDDEN)
      return
    }
    const applyPaste = (resolvedImageRows: File[][][], unreadableCount: number) => {
      try {
        const pasted = cells.length ? pasteQuoteGridCells(rowsRef.current, startRow, startColumn, cells, blank) : [...rowsRef.current]
        while (pasted.length < startRow + resolvedImageRows.length) pasted.push(blank())
        let truncated = false
        const withImages = resolvedImageRows.reduce((current, line, offset) => line.reduce((next, files, column) => {
          const slot = imageField(column) === 'cadImages' ? 'cadImages' : 'images'
          if (files.length > Math.max(0, 10 - (next[startRow + offset]?.[slot]?.length ?? 0))) truncated = true
          return appendFiles(next, startRow + offset, files, slot)
        }, current), pasted)
        setRows(withImages)
        setError([
          truncated ? '每行产品图片及CAD图各最多 10 张，已忽略多余图片。' : '',
          unreadableCount ? (withImages.some((row) => row.images.length || row.cadImages?.length) ? IMAGE_FILE_UNREADABLE_IGNORED_MESSAGE : IMAGE_FILE_UNREADABLE_MESSAGE) : '',
        ].filter(Boolean).join(' '))
      }
      catch (reason) { setError(reason instanceof Error ? reason.message : '粘贴失败，请检查单元格范围。') }
    }
    if (!hasImages) {
      applyPaste(imageRows, 0)
      return
    }
    void (async () => {
      let unreadableCount = 0
      const snappedImageRows = await Promise.all(imageRows.map((line) => Promise.all(line.map(async (files) => {
        const results = await Promise.all(files.map(async (file) => {
          try { return await snapshotLocalFile(file) }
          catch { unreadableCount += 1; return null }
        }))
        return results.filter((file): file is File => Boolean(file))
      }))))
      applyPaste(snappedImageRows, unreadableCount)
    })()
  }
  const submit = async () => {
    if (pending.current) return
    pending.current = true; setBusy(true); setError(''); setResult(null)
    try {
      const next = await onSubmit(rows.map(({ files: _files, ...product }) => product))
      const saved = new Set(next.savedProductIds)
      const remaining = rows.filter((row) => !saved.has(row.id))
      const retainedUrls = new Set(remaining.flatMap((row) => [...row.images, ...(row.cadImages ?? [])].map((image) => image.url)))
      rows.filter((row) => saved.has(row.id)).forEach((row) => [...row.images, ...(row.cadImages ?? [])].forEach((image) => {
        if (image.url.startsWith('blob:') && !retainedUrls.has(image.url)) URL.revokeObjectURL(image.url)
      }))
      setRows(remaining); setSelected({ row: 0, column: 0 }); setResult(next)
    }
    catch (reason) { setError(reason instanceof Error ? reason.message : '报价提交失败，请检查后重试。') }
    finally { pending.current = false; setBusy(false) }
  }

  return <div className="ui-overlay fixed inset-0 z-40 grid place-items-center p-4">
    <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="quote-grid-title" tabIndex={-1} onPaste={paste}
      className="ui-dialog flex max-h-[calc(100vh-32px)] w-full max-w-[min(96vw,1600px)] flex-col overflow-hidden rounded-xl border border-border bg-white shadow-xl">
      <header className="flex shrink-0 items-center justify-between border-b border-border px-5 py-4">
        <div><h2 id="quote-grid-title" className="text-lg font-semibold text-ink-strong">新建报价</h2><p className="mt-1 text-xs text-muted">每行一款产品，单款与批量统一填写。</p></div>
        <button type="button" aria-label="关闭" disabled={busy} onClick={requestClose} className="grid size-9 shrink-0 place-items-center rounded-md text-muted hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50"><X size={18} /></button>
      </header>
      <div className="min-h-0 flex-1 space-y-3 overflow-auto p-5">
        <QuoteCreationFeedback result={result} />
        <fieldset disabled={busy} className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm text-text">添加行数
            <input aria-label="添加行数" type="number" min={1} max={100 - rows.length} step={1} inputMode="numeric" disabled={busy || rows.length >= 100}
              value={rowCount} onChange={(event) => setRowCount(event.target.value)} onPaste={(event) => event.stopPropagation()}
              onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); const count = Number(rowCount); if (Number.isInteger(count) && count > 0 && count <= 100 - rows.length) { setRows((current) => [...current, ...Array.from({ length: count }, blank)]); setError('') } else setError(`请输入 1 到 ${100 - rows.length} 之间的行数。`) } }}
              className="h-9 w-20 rounded-md border border-border bg-white px-2 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/15 disabled:bg-slate-50 disabled:text-muted" />
            行
          </label>
          <UiButton icon={Plus} disabled={busy || rows.length >= 100} onClick={() => { const count = Number(rowCount); if (!Number.isInteger(count) || count < 1 || count > 100 - rows.length) { setError(`请输入 1 到 ${100 - rows.length} 之间的行数。`); return } setRows((current) => [...current, ...Array.from({ length: count }, blank)]); setError('') }}>添加</UiButton>
          <span className="text-xs text-muted">共 {rows.length} 行 / 最多 100 行</span>
          <div className="ml-auto flex items-center gap-2 text-sm text-text">
            <span>行高</span>
            <div role="group" aria-label="行高" className="flex overflow-hidden rounded-md border border-border">
              {([{ label: '低', height: 41 }, { label: '中', height: 81 }, { label: '高', height: 121 }]).map((option) => <button key={option.label} type="button" aria-pressed={rowHeight === option.height} disabled={busy}
                onClick={() => applyRowHeight(option.height)} className={`h-9 w-11 border-r border-border last:border-r-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand disabled:opacity-50 ${rowHeight === option.height ? 'bg-[#e5f4ef] font-semibold text-brand' : 'bg-white hover:bg-surface-muted'}`}>{option.label}</button>)}
            </div>
            <label className="flex items-center gap-1 text-xs text-muted">自定义
              <input aria-label="自定义行高" type="number" min={41} max={200} step={1} value={rowHeightInput} disabled={busy}
                onChange={(event) => updateRowHeightInput(event.target.value)} onBlur={normalizeRowHeightInput}
                className="h-9 w-[68px] rounded-md border border-border bg-white px-2 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/15 disabled:bg-slate-50" /> px
            </label>
          </div>
        </div>
        <div className="rounded-lg border border-[#cce9df] bg-brand-surface px-3 py-2 text-xs leading-6 text-text">
          <p>每行一款产品，可粘贴 Excel 区域或添加图片。</p>
          <details><summary tabIndex={0} className="w-fit cursor-pointer rounded font-medium text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">粘贴、填充与图片说明</summary>
            <p className="mt-1">选中起始单元格后按 Ctrl+V，可粘贴 Excel 单元格区域；按当前列顺序匹配。选中单元格后可拖动右下角填充柄向下复制，双击可填充到最后一行。{canUploadCad ? '产品图片和CAD图单元格支持粘贴剪贴板图片，也可选择图片文件；CAD图选填。' : '产品图片单元格支持粘贴剪贴板图片，也可选择图片文件。'}右上角可切换低、中、高行高，或输入 41–200 px 的自定义行高。</p>
          </details>
        </div>
        {error && <p role="alert" className="whitespace-pre-line rounded bg-danger-surface p-2 text-sm text-danger">{error}</p>}
        <div className="workspace-table-body-scroll-y max-h-[50vh] overflow-auto rounded-lg border border-border" aria-label="报价编辑表格">
          <table ref={table} className="w-full min-w-[1450px] table-fixed border-separate border-spacing-0 text-left text-[12px] text-text">
            <colgroup><col style={{ width: 44 }} />{columns.map(({ key, width }) => <col key={key} style={{ width }} />)}{imageSlots.map((slot) => <col key={slot} style={{ width: 270 }} />)}<col style={{ width: 64 }} /></colgroup>
            <thead className="sticky top-0 z-20 bg-surface-muted text-text"><tr>
              {['行号', ...columns.map(({ label }) => label), '产品图片 *', ...(canUploadCad ? ['CAD图（选填）'] : []), '操作'].map((label) => <th key={label} scope="col" className={`border-b border-r border-border bg-surface-muted px-2 py-2 font-semibold ${label === '产品图片 *' ? 'text-danger' : ''} ${label === '操作' ? 'sticky right-0 z-30 shadow-[-1px_0_0_var(--color-border)]' : ''}`}>{label}</th>)}
            </tr></thead>
            <tbody>{rows.map((row, index) => <tr key={row.id} data-product-id={row.id} style={{ height: rowHeight }}>
              <td className="border-b border-r border-border-subtle px-3 text-muted">{index + 1}</td>
              {columns.map(({ key, label }, column) => { const props = cellProps(index, column); return <td key={key} {...props}>
                <div data-cell={index * columns.length + column} className="relative">
                  {key === 'material' || key === 'style' ? <div className="px-1">
                    <FieldSelect ariaLabel={`第${index + 1}行 ${label}`} value={row[key]} options={key === 'material' ? MATERIAL_OPTIONS : STYLE_OPTIONS}
                      includeEmpty emptyLabel="请选择" searchable clipboard disabled={busy} size="sm" onChange={(value) => update(index, key, value)} />
                  </div> : <textarea rows={1} aria-label={`第${index + 1}行 ${label}`} value={row[key] ?? ''} maxLength={key === 'supplierNote' ? 2000 : undefined} onChange={(event) => update(index, key, event.target.value)}
                    className="block h-10 w-full bg-transparent px-2.5 text-[13px] text-ink outline-none focus:bg-surface-muted" />}
                </div>
                {handle(index, column, label)}
              </td> })}
              {imageSlots.map((slot, slotIndex) => {
                const column = columns.length + slotIndex
                const label = slot === 'images' ? '产品图片' : 'CAD图'
                const props = cellProps(index, column)
                return <td key={slot} {...props} data-image-row={index} data-image-slot={slot} aria-label={`第${index + 1}行${label}，点击后可粘贴图片`} className={`${props.className} px-2 focus-within:bg-surface-muted`}>
                  <QuoteGridImageCell images={row[slot] ?? []} row={index} label={label} height={rowHeight} onAdd={() => { filesRef.current?.setAttribute('data-row', String(index)); filesRef.current?.setAttribute('data-slot', slot); filesRef.current?.click() }} onRemove={(id) => removeImage(index, id, slot)} />
                  {handle(index, column, label)}
                </td>
              })}
              <td className="sticky right-0 z-[1] border-b border-border-subtle bg-white text-center shadow-[-1px_0_0_var(--color-border)]"><button type="button" aria-label={`删除第${index + 1}行`} disabled={busy || rows.length === 1} onClick={() => setRows((current) => current.filter((_, rowIndex) => rowIndex !== index))} className="grid size-8 place-items-center text-danger disabled:opacity-40"><Trash2 size={14} /></button></td>
            </tr>)}</tbody>
          </table>
        </div>
        <input ref={filesRef} type="file" accept="image/*" multiple className="hidden" onChange={(event) => { const index = Number(event.currentTarget.getAttribute('data-row') ?? 0); void addFiles(index, Array.from(event.currentTarget.files ?? []), event.currentTarget.getAttribute('data-slot') === 'cadImages' ? 'cadImages' : 'images'); event.currentTarget.value = '' }} />
        </fieldset>
      </div>
      <footer className="flex shrink-0 flex-wrap items-center justify-end gap-3 border-t border-border px-5 py-4">
        <div className="flex gap-2"><UiButton disabled={busy} onClick={requestClose}>取消</UiButton><UiButton variant="primary" icon={Send} disabled={busy} onClick={() => void submit()}>{busy ? '提交中…' : '提交报价'}</UiButton></div>
      </footer>
    </section>
    {exitOpen && <GridExitConfirmation summary={exitSummary} onContinue={() => setExitOpen(false)} onExit={onClose} />}
  </div>
}
