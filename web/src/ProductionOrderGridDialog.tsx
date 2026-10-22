import { useRef, useState, type ClipboardEvent } from 'react'
import { Plus, X } from 'lucide-react'
import type { ProductionOrderFile } from './ProductionOrderDialog'
import { requestJsonWithIdempotency } from './apiClient'
import { manualProductionOrderSchema } from '../../shared/manual-production-order-input'
import { manualProductionErrorMessages } from '../../shared/manual-production-order-errors'
import { readableProductionOrderError } from './productionOrderErrors'
import { UiButton } from './UiButton'
import { ProductionGridFieldOrderControl, ProductionGridFieldOrderPanel } from './ProductionGridFieldOrderControl'
import { ProductionOrderGridTable } from './ProductionOrderGridTable'
import { GRID_MAX_ROWS, fillGridDown, gridAttachmentColumns, gridColumns, newGridRow, orderedGridColumns, parseGridClipboard, pasteGridCells, readGridColumnOrder, reorderGridColumn, updateGridCell, validateGridAttachments, writeGridColumnOrder, type GridField, type GridRow } from './productionOrderGridModel'

function clipboardCells(event: ClipboardEvent) {
  const html = event.clipboardData.getData('text/html')
  const table = html ? new DOMParser().parseFromString(html, 'text/html').querySelector('table') : null
  if (table) return Array.from(table.rows, (row) => Array.from(row.cells, (cell) => cell.textContent ?? ''))
  const text = event.clipboardData.getData('text/plain')
  return text ? parseGridClipboard(text) : null
}

export function ProductionOrderGridDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (orderId: string) => void }) {
  const [rows, setRows] = useState<GridRow[]>([newGridRow()])
  const [rowsToAdd, setRowsToAdd] = useState('1')
  const [rowHeight, setRowHeight] = useState(41)
  const [rowHeightInput, setRowHeightInput] = useState('41')
  const [columnOrder, setColumnOrder] = useState(readGridColumnOrder)
  const [fieldOrderOpen, setFieldOrderOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const busyRef = useRef(false)

  const applyRowHeight = (height: number) => {
    if (busyRef.current) return
    setRowHeight(height)
    setRowHeightInput(String(height))
  }
  const updateRowHeightInput = (value: string) => {
    setRowHeightInput(value)
    const parsed = Number(value)
    if (!busyRef.current && /^\d+$/.test(value) && Number.isInteger(parsed) && parsed >= 41 && parsed <= 200) setRowHeight(parsed)
  }
  const normalizeRowHeightInput = () => {
    const parsed = Number(rowHeightInput)
    if (!/^\d+$/.test(rowHeightInput) || !Number.isInteger(parsed) || parsed < 41 || parsed > 200) setRowHeightInput(String(rowHeight))
  }

  const addRows = () => {
    if (busyRef.current) return
    const count = Number(rowsToAdd)
    if (!/^\d+$/.test(rowsToAdd.trim()) || !Number.isSafeInteger(count) || count < 1) {
      setMessage('请输入大于 0 的整数行数。'); return
    }
    const remaining = GRID_MAX_ROWS - rows.length
    if (count > remaining) {
      setMessage(`最多还能添加 ${remaining} 行（总行数最多 ${GRID_MAX_ROWS} 行）。`); return
    }
    setRows((current) => [...current, ...Array.from({ length: count }, () => newGridRow())])
    setMessage('')
  }
  const update = (rowId: string, key: GridField, value: string) => {
    if (busyRef.current) return
    setRows((current) => current.map((row) => row.rowId === rowId ? updateGridCell(row, key, value) : row))
  }
  const addFiles = (rowId: string, slot: ProductionOrderFile['slot'], files: File[]) => {
    const row = rows.find((item) => item.rowId === rowId)
    if (!files.length || busyRef.current || !row || row.ok) return
    try {
      const attachments = [...(row.attachments ?? []), ...files.map((file) => ({ slot, file }))]
      validateGridAttachments(attachments)
      setRows((current) => current.map((item) => item.rowId === rowId ? { ...item, attachments, result: undefined } : item))
      setMessage('')
    } catch (reason) { setMessage(reason instanceof Error ? reason.message : '添加附件失败，请重试。') }
  }
  const removeFile = (rowId: string, index: number) => {
    if (busyRef.current) return
    setRows((current) => current.map((row) => row.rowId === rowId && !row.ok
      ? { ...row, attachments: (row.attachments ?? []).filter((_, i) => i !== index), result: undefined } : row))
  }
  const paste = (event: ClipboardEvent, rowIndex = 0, column = 0) => {
    if (busyRef.current || rows[rowIndex]?.ok) { event.preventDefault(); return }
    const files = Array.from(event.clipboardData.files)
    const attachment = gridAttachmentColumns[column - gridColumns.length]
    if (files.length && attachment) {
      event.preventDefault()
      addFiles(rows[rowIndex].rowId, attachment.slot, files)
      return
    }
    const text = event.clipboardData.getData('text/plain')
    const html = event.clipboardData.getData('text/html')
    // Excel may include a rendered image alongside the copied cell values.
    const cells = clipboardCells(event)
    if (!cells) {
      if (files.length) {
        event.preventDefault()
        setMessage(files.some((file) => /\.xlsx?$/i.test(file.name))
          ? '请在 Excel 中复制单元格，再选中表格中的起始单元格粘贴。'
          : '请先选中产品图、客户 Logo 或 DXF 附件单元格，再粘贴文件。')
      }
      return
    }
    // Plain prose in a textarea keeps its normal editing behavior, including line breaks.
    if (event.target instanceof HTMLTextAreaElement && !text.includes('\t') && !/<table[\s>]/i.test(html)) return
    event.preventDefault()
    try { setRows(pasteGridCells(rows, rowIndex, column, cells, columnOrder)); setMessage('') }
    catch (reason) { setMessage(reason instanceof Error ? reason.message : '粘贴失败，请检查单元格范围。') }
  }
  const fill = (sourceRow: number, endRow: number, column: number) => {
    if (busyRef.current) return
    try { setRows(fillGridDown(rows, sourceRow, endRow, column, columnOrder)); setMessage('') }
    catch (reason) { setMessage(reason instanceof Error ? reason.message : '向下填充失败，请重试。') }
  }
  const submit = async () => {
    if (busyRef.current) return
    busyRef.current = true; setBusy(true); setMessage('')
    let firstCreated = ''
    const next = [...rows]
    try {
      for (let index = 0; index < next.length; index++) {
        const row = next[index]
        if (row.ok) continue
        const parsed = manualProductionOrderSchema.safeParse({ ...row, orderType: row.orderType[0] })
        const errors = parsed.success ? [] : parsed.error.issues.map((issue) => manualProductionErrorMessages[issue.message] ?? '请检查本行字段。')
        if (!(row.attachments ?? []).some((item) => item.slot === 'productImages')) errors.push('请上传产品图片。')
        try { validateGridAttachments(row.attachments ?? []) }
        catch (reason) { errors.push(reason instanceof Error ? reason.message : '请检查本行附件。') }
        if (!parsed.success || errors.length) {
          next[index] = { ...row, result: [...new Set(errors)].join(' ') }; continue
        }
        try {
          const form = new FormData()
          form.append('payload', JSON.stringify(parsed.data))
          ;(row.attachments ?? []).forEach(({ slot, file }) => form.append(slot, file, file.name))
          const created = await requestJsonWithIdempotency<{ orderId: string }>('/api/production-workspace', { method: 'POST', headers: { 'Idempotency-Key': row.idempotencyKey }, body: form })
          firstCreated ||= created.orderId
          next[index] = { ...row, result: '已创建', ok: true }
        } catch (reason) { next[index] = { ...row, result: readableProductionOrderError(reason, '创建失败，请修改后重试。') } }
        setRows([...next])
      }
      setRows(next)
      if (firstCreated && next.every((row) => row.ok)) onCreated(firstCreated)
    } finally { busyRef.current = false; setBusy(false) }
  }
  const failedRows = rows.map((row, index) => ({ row, number: index + 1 })).filter(({ row }) => row.result && !row.ok)
  const reorder = (source: GridField, target: GridField, after: boolean) => {
    if (busyRef.current) return
    const next = reorderGridColumn(columnOrder, source, target, after)
    setColumnOrder(next)
    writeGridColumnOrder(next)
  }

  return <div className="ui-overlay fixed inset-0 z-40 grid place-items-center p-4">
    <section role="dialog" aria-modal="true" aria-labelledby="production-grid-title" onPaste={(event) => paste(event)}
      className="ui-dialog flex max-h-[calc(100vh-32px)] w-full max-w-[min(96vw,1600px)] flex-col overflow-hidden rounded-xl border border-border bg-white shadow-xl">
      <header className="flex shrink-0 items-center justify-between border-b border-border px-5 py-4">
        <div><h2 id="production-grid-title" className="text-lg font-semibold text-[#1f3038]">新建生产单</h2><p className="mt-1 text-xs text-muted">每行一张生产单，单条与批量统一填写。</p></div>
        <button type="button" aria-label="关闭" disabled={busy} onClick={onClose}><X size={18} /></button>
      </header>
      <div className="min-h-0 flex-1 space-y-3 overflow-auto p-5">
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm text-[#42645a]">
            添加行数
            <input aria-label="添加行数" type="number" min={1} max={GRID_MAX_ROWS - rows.length} step={1} inputMode="numeric"
              disabled={busy || rows.length >= GRID_MAX_ROWS} value={rowsToAdd} onChange={(event) => setRowsToAdd(event.target.value)}
              onPaste={(event) => event.stopPropagation()}
              onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addRows() } }}
              className="h-9 w-20 rounded-md border border-border bg-white px-2 text-sm outline-none focus:border-primary disabled:bg-slate-50 disabled:text-muted" />
            行
          </label>
          <UiButton icon={Plus} disabled={busy || rows.length >= GRID_MAX_ROWS} onClick={addRows}>添加</UiButton>
          <span className="text-xs text-muted">共 {rows.length} 行 / 最多 {GRID_MAX_ROWS} 行</span>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2 text-sm text-[#42645a]">
            <ProductionGridFieldOrderControl open={fieldOrderOpen} disabled={busy} onOpenChange={setFieldOrderOpen} />
            <span>行高</span>
            <div role="group" aria-label="行高" className="flex overflow-hidden rounded-md border border-border">
              {([{ label: '低', height: 41 }, { label: '中', height: 81 }, { label: '高', height: 121 }]).map((option) => (
                <button key={option.label} type="button" aria-pressed={rowHeight === option.height} disabled={busy}
                  onClick={() => applyRowHeight(option.height)}
                  className={`h-9 w-11 border-r border-border last:border-r-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand disabled:opacity-50 ${rowHeight === option.height ? 'bg-[#e5f4ef] font-semibold text-brand' : 'bg-white hover:bg-[#f5f8f8]'}`}>
                  {option.label}
                </button>
              ))}
            </div>
            <label className="flex items-center gap-1 text-xs text-muted">自定义
              <input aria-label="自定义行高" type="number" min={41} max={200} step={1} value={rowHeightInput} disabled={busy}
                onChange={(event) => updateRowHeightInput(event.target.value)} onBlur={normalizeRowHeightInput}
                className="h-9 w-[68px] rounded-md border border-border bg-white px-2 text-sm text-[#2a3c45] outline-none focus:border-primary disabled:bg-slate-50" /> px
            </label>
          </div>
        </div>
        {fieldOrderOpen ? <ProductionGridFieldOrderPanel columns={orderedGridColumns(columnOrder)} disabled={busy} onMove={reorder}
          onReset={() => {
            const defaults = gridColumns.map((column) => column.key)
            setColumnOrder(defaults)
            writeGridColumnOrder(defaults)
          }} onClose={() => setFieldOrderOpen(false)} /> : <>
          <p className="rounded-lg border border-[#cce9df] bg-[#f1faf6] px-3 py-2 text-xs leading-6 text-[#42645a]">
            选中起始单元格后按 Ctrl+V，可粘贴 Excel 单元格区域；带表头时按列名匹配。拖动单元格右下角的小方块向下填充，双击可填充到最后一行。右上角可切换低、中、高行高，或输入 41–200 px 的自定义行高。附件列支持粘贴、拖入或选择实际文件。
          </p>
          {message && <p role="alert" className="whitespace-pre-line rounded bg-danger-surface p-2 text-sm text-danger">{message}</p>}
          <ProductionOrderGridTable rows={rows} busy={busy} columnOrder={columnOrder} onUpdate={update} onFiles={addFiles} onRemoveFile={removeFile}
            rowHeight={rowHeight}
            onDelete={(rowId) => { if (!busyRef.current) setRows((current) => current.filter((row) => row.rowId !== rowId || row.ok)) }}
            onPaste={paste} onFill={fill} />
        </>}
        {!!failedRows.length && <div role="alert" className="space-y-1 rounded bg-danger-surface p-3 text-sm text-danger">
          {failedRows.map(({ row, number }) => <p key={row.rowId}>第 {number} 行：{row.result}</p>)}
        </div>}
      </div>
      <footer className="flex shrink-0 flex-wrap items-center justify-end gap-3 border-t border-border px-5 py-4">
        <div className="flex gap-2"><UiButton disabled={busy} onClick={onClose}>取消</UiButton><UiButton variant="primary" disabled={busy} onClick={() => void submit()}>{busy ? '提交中…' : '提交生产单'}</UiButton></div>
      </footer>
    </section>
  </div>
}
