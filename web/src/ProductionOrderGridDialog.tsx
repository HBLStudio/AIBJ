import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type ReactNode } from 'react'
import { Plus, X } from 'lucide-react'
import type { ProductionOrderFile } from './ProductionOrderDialog'
import { ApiError, requestJson, requestJsonWithIdempotency } from './apiClient'
import type { ProductionCreationRole } from '../../shared/production-creation-role'
import { readableProductionOrderError } from './productionOrderErrors'
import { UiButton } from './UiButton'
import { ProductionOrderGridTable } from './ProductionOrderGridTable'
import { GRID_MAX_ROWS, appendImportedProductionRows, fillGridDown, creationGridDisplayColumns, gridColumnId, newGridRow, parseGridClipboard, updateGridCell, validateGridAttachments, type GridField, type GridRow, type ProductionGridHandler } from './productionOrderGridModel'
import { validateProductionGridRow } from './productionGridValidation'
import { clipboardImageFilesByCell, parseClipboardHtmlTable } from './clipboardImageGrid'
import { ProductionGridExcelActions } from './ProductionGridExcelActions'
import { ProductionGridColumnSettings } from './ProductionGridColumnSettings'
import { readProductionGridColumnOrder, saveProductionGridColumnOrder } from './productionGridColumnOrder'
import { pasteProductionGridClipboard } from './productionGridClipboard'
import { GridExitConfirmation } from './GridExitConfirmation'
import { productionGridExitSummary } from './gridExitSummary'
import { useNewQuoteDialogFocus } from './useNewQuoteDialogFocus'

function clipboardCells(event: ClipboardEvent) {
  const html = event.clipboardData.getData('text/html')
  const table = parseClipboardHtmlTable(html)
  if (table) return table.cells
  const text = event.clipboardData.getData('text/plain')
  return text ? parseGridClipboard(text) : null
}

export function ProductionOrderGridDialog({ creationRole = 'sales', initialRows, identityControls, onRowsChange, onBusyChange, onClose, onCreated }: {
  creationRole?: ProductionCreationRole | null; initialRows?: GridRow[]; identityControls?: ReactNode
  onRowsChange?: (rows: GridRow[]) => void; onBusyChange?: (busy: boolean) => void
  onClose: () => void; onCreated: (orderId: string) => void
}) {
  const role = creationRole ?? 'sales'
  const [columnOrder, setColumnOrder] = useState<string[]>(() => readProductionGridColumnOrder(role))
  const [orderWarning, setOrderWarning] = useState('')
  const displayColumns = creationGridDisplayColumns(role, columnOrder)
  const [rows, setRows] = useState<GridRow[]>(() => initialRows ?? [newGridRow()])
  const [rowsToAdd, setRowsToAdd] = useState('1')
  const [rowHeight, setRowHeight] = useState(41)
  const [rowHeightInput, setRowHeightInput] = useState('41')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [showValidation, setShowValidation] = useState(false)
  const [focusTarget, setFocusTarget] = useState<{ rowId: string; field: string } | null>(null)
  const [handlers, setHandlers] = useState<ProductionGridHandler[]>([])
  const [handlersLoading, setHandlersLoading] = useState(role === 'sales')
  const [handlersError, setHandlersError] = useState('')
  const [handlerLoadKey, setHandlerLoadKey] = useState(0)
  const busyRef = useRef(false)
  const dialogRef = useRef<HTMLElement>(null)
  const [exitOpen, setExitOpen] = useState(false)
  const exitSummary = productionGridExitSummary(rows)
  const requestClose = () => {
    if (busyRef.current) return
    if (exitSummary.rowCount) setExitOpen(true)
    else onClose()
  }
  useNewQuoteDialogFocus(dialogRef, busy || exitOpen, requestClose)
  useEffect(() => { onRowsChange?.(rows) }, [rows, onRowsChange])
  useEffect(() => { onBusyChange?.(busy) }, [busy, onBusyChange])
  const failedRows = useMemo(() => rows.flatMap((row, index) => {
    if (row.ok) return []
    const localIssues = showValidation ? validateProductionGridRow(row, role).issues : []
    const issues = row.result ? [...localIssues, { field: row.resultField, message: row.result }] : localIssues
    return issues.length ? [{ rowId: row.rowId, number: index + 1, issues, unsubmitted: localIssues.length > 0 && !row.result }] : []
  }), [rows, role, showValidation])
  const focusableFields = new Set<string>(displayColumns.map(gridColumnId))
  const remainingRows = Math.max(0, GRID_MAX_ROWS - rows.length)
  useEffect(() => {
    if (role !== 'sales') return
    let active = true
    setHandlersLoading(true)
    setHandlersError('')
    void requestJson<{ users?: ProductionGridHandler[] }>('/api/production-orders/handlers').then((result) => {
      if (active) setHandlers((result.users ?? []).filter((person) => typeof person.unionId === 'string' && person.unionId.trim() && !person.unionId.startsWith('ou_') && typeof person.name === 'string'))
    }).catch((reason) => {
      if (active) setHandlersError(readableProductionOrderError(reason, '跟单员名单加载失败，请重试。'))
    }).finally(() => { if (active) setHandlersLoading(false) })
    return () => { active = false }
  }, [role, handlerLoadKey])

  useEffect(() => {
    if (!/^\d+$/.test(rowsToAdd)) return
    const count = Number(rowsToAdd)
    if (Number.isFinite(count) && count > remainingRows) setRowsToAdd(String(remainingRows))
  }, [remainingRows, rowsToAdd])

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
    if (count > remainingRows) {
      setMessage(`最多还能添加 ${remainingRows} 行（总行数最多 ${GRID_MAX_ROWS} 行）。`); return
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
      validateGridAttachments(attachments, { unlimitedProductImages: role === 'sales' })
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
    const selected = displayColumns[column]
    const attachment = selected && 'slot' in selected ? selected : undefined
    const html = event.clipboardData.getData('text/html')
    const htmlTable = parseClipboardHtmlTable(html)
    const text = event.clipboardData.getData('text/plain')
    const cells = clipboardCells(event)
    const sourceRows = cells?.length || 1
    const sourceColumns = cells?.reduce((max, row) => Math.max(max, row.length), 0) || 1
    const rawFiles = Array.from(event.clipboardData.files ?? [])
    const imageGrid = clipboardImageFilesByCell(event.clipboardData, htmlTable, sourceRows, sourceColumns)
    const hasImages = imageGrid.some((row) => row.some((files) => files.length))
    // Excel may include a rendered image alongside the copied cell values.
    if (!cells && (!attachment || (!hasImages && attachment.slot !== 'dxfFiles'))) {
      if (rawFiles.length) {
        event.preventDefault()
        setMessage(rawFiles.some((file) => /\.xlsx?$/i.test(file.name))
          ? '如需导入工作簿，请使用上方「导入 Excel」；也可在 Excel 中复制单元格后粘贴。'
          : '请先选中产品图、LOGO图或 DXF 附件单元格，再粘贴文件。')
      }
      return
    }
    // Plain prose in a textarea keeps its normal editing behavior, including line breaks.
    if (event.target instanceof HTMLTextAreaElement && !text.includes('\t') && !/<table[\s>]/i.test(html)) return
    event.preventDefault()
    try { setRows(pasteProductionGridClipboard(rows, rowIndex, column, cells, imageGrid, rawFiles, role, columnOrder, handlers)); setMessage('') }
    catch (reason) { setMessage(reason instanceof Error ? reason.message : '粘贴失败，请检查单元格范围。') }
  }
  const fill = (sourceRow: number, endRow: number, column: number) => {
    if (busyRef.current) return
    try { setRows(fillGridDown(rows, sourceRow, endRow, column, role, columnOrder)); setMessage('') }
    catch (reason) { setMessage(reason instanceof Error ? reason.message : '向下填充失败，请重试。') }
  }
  const submit = async () => {
    if (busyRef.current || !creationRole) return
    busyRef.current = true; setBusy(true); setMessage(''); setShowValidation(true)
    let firstCreated = ''
    let firstIssue: typeof focusTarget = null
    const next = [...rows]
    try {
      for (let index = 0; index < next.length; index++) {
        const row = next[index]
        if (row.ok) continue
        const { parsed, issues } = validateProductionGridRow(row, role)
        if (!parsed.success || issues.length) {
          const field = issues.find((issue) => issue.field && focusableFields.has(issue.field))?.field
          if (field) firstIssue ??= { rowId: row.rowId, field }
          next[index] = { ...row, result: undefined }; continue
        }
        try {
          const form = new FormData()
          form.append('payload', JSON.stringify(parsed.data))
          ;(row.attachments ?? []).forEach(({ slot, file }) => form.append(slot, file, file.name))
          const created = await requestJsonWithIdempotency<{ orderId: string }>('/api/production-workspace', { method: 'POST', headers: { 'Idempotency-Key': row.idempotencyKey }, body: form })
          firstCreated ||= created.orderId
          next[index] = { ...row, result: '已创建', ok: true }
        } catch (reason) {
          const field = reason instanceof ApiError ? reason.field ?? (reason.code === 'production_order_product_image_required' ? 'productImages' : undefined) : undefined
          if (field && focusableFields.has(field)) firstIssue ??= { rowId: row.rowId, field }
          next[index] = { ...row, result: readableProductionOrderError(reason, '未能确认本行创建结果，请保留已填内容并凭请求编号核对。'), resultField: field }
        }
        setRows([...next])
      }
      setRows(next)
      if (firstCreated && next.every((row) => row.ok)) onCreated(firstCreated)
    } finally { busyRef.current = false; setBusy(false); setFocusTarget(firstIssue) }
  }
  const createdCount = rows.filter(({ ok }) => ok).length
  return <div className="ui-overlay fixed inset-0 z-40 grid place-items-center p-4">
    <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="production-grid-title" tabIndex={-1} onPaste={(event) => paste(event)}
      className="ui-dialog flex max-h-[calc(100vh-32px)] w-full max-w-[min(96vw,1600px)] flex-col overflow-hidden rounded-xl border border-border bg-white shadow-xl">
      <header className="flex shrink-0 items-center justify-between border-b border-border px-5 py-4">
        <div><h2 id="production-grid-title" className="text-lg font-semibold text-[#1f3038]">新建生产单</h2>{identityControls}</div>
        <button type="button" aria-label="关闭" disabled={busy} onClick={requestClose} className="grid size-9 shrink-0 place-items-center rounded-md text-muted hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50"><X size={18} /></button>
      </header>
      <div hidden={!creationRole} className="min-h-0 flex-1 space-y-3 overflow-auto p-5">
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm text-[#42645a]">
            添加行数
            <input aria-label="添加行数" type="number" min={1} max={remainingRows} step={1} inputMode="numeric"
              disabled={busy || rows.length >= GRID_MAX_ROWS} value={rowsToAdd} onChange={(event) => {
                const value = event.target.value
                if (!/^\d+$/.test(value)) { setRowsToAdd(value); return }
                const count = Number(value)
                setRowsToAdd(Number.isFinite(count) && count > remainingRows ? String(remainingRows) : value)
              }}
              onPaste={(event) => event.stopPropagation()}
              onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addRows() } }}
              className="h-9 w-20 rounded-md border border-border bg-white px-2 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/15 disabled:bg-slate-50 disabled:text-muted" />
            行
          </label>
          <UiButton icon={Plus} disabled={busy || rows.length >= GRID_MAX_ROWS} onClick={addRows}>添加</UiButton>
          <span className="text-xs text-muted">共 {rows.length} 行 / 最多 {GRID_MAX_ROWS} 行</span>
          <ProductionGridExcelActions creationRole={role} disabled={busy || (role === 'sales' && handlersLoading)} handlers={handlers} onBusy={(value) => { busyRef.current = value; setBusy(value) }} onError={setMessage}
            onImported={(imported) => {
              setRows(appendImportedProductionRows(rows, imported))
            }} />
          <ProductionGridColumnSettings role={role} order={columnOrder} disabled={busy} onChange={(next) => {
            if (busyRef.current) return
            setColumnOrder(next)
            setOrderWarning(saveProductionGridColumnOrder(role, next) ? '' : '字段顺序已在本次弹窗生效，但浏览器未能保存；下次打开可能恢复默认。')
          }} />
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2 text-sm text-[#42645a]">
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
                className="h-9 w-[68px] rounded-md border border-border bg-white px-2 text-sm text-[#2a3c45] outline-none focus:border-brand focus:ring-2 focus:ring-brand/15 disabled:bg-slate-50" /> px
            </label>
          </div>
        </div>
        {message && <p role="alert" className="whitespace-pre-line rounded bg-danger-surface p-2 text-sm text-danger">{message}</p>}
        {role === 'sales' && !handlersLoading && (handlersError || !handlers.length) && <div role={handlersError ? 'alert' : 'status'} className="flex items-center gap-2 text-sm text-danger">
          <span>{handlersError || '暂无可选跟单员。'}</span><UiButton disabled={busy} onClick={() => setHandlerLoadKey((key) => key + 1)}>重新加载跟单员</UiButton>
        </div>}
        {orderWarning && <p role="status" className="rounded bg-warning-surface p-2 text-sm text-warning">{orderWarning}</p>}
        <ProductionOrderGridTable key={`${role}:${columnOrder.join(',')}`} creationRole={role} columnOrder={columnOrder} rows={rows} busy={busy} onUpdate={update} onFiles={addFiles} onRemoveFile={removeFile}
          rowHeight={rowHeight} handlers={handlers} handlersLoading={handlersLoading} focusTarget={focusTarget} validationRows={failedRows}
          onDelete={(rowId) => { if (!busyRef.current) setRows((current) => current.filter((row) => row.rowId !== rowId || row.ok)) }}
          onPaste={paste} onFill={fill} />
      </div>
      <footer className="shrink-0 space-y-2 border-t border-border px-5 py-3">
        {creationRole && !!failedRows.length && <div role="alert" className="max-h-24 space-y-1 overflow-auto rounded bg-danger-surface p-2 text-sm text-danger">
          {createdCount > 0 && <p>已创建 {createdCount} 行，不会重复提交。</p>}
          {failedRows.map(({ rowId, number, issues, unsubmitted }) => <div key={rowId} className="flex flex-wrap items-baseline gap-x-2">
            <strong>第 {number} 行{unsubmitted ? '（未提交）' : ''}：</strong>
            {issues.map(({ field, message }, index) => field && focusableFields.has(field)
              ? <button key={index} type="button" disabled={busy} onClick={() => setFocusTarget({ rowId, field })} className="text-left underline underline-offset-2 focus-visible:outline focus-visible:outline-1">{message}</button>
              : <span key={index}>{message}</span>)}
          </div>)}
        </div>}
        <div className="flex justify-end gap-2"><UiButton disabled={busy} onClick={requestClose}>取消</UiButton><UiButton variant="primary" disabled={busy || !creationRole} onClick={() => void submit()}>{busy ? '提交中…' : '提交生产单'}</UiButton></div>
      </footer>
    </section>
    {exitOpen && <GridExitConfirmation summary={exitSummary} retainsTextDraft={Boolean(onRowsChange)}
      onContinue={() => setExitOpen(false)} onExit={onClose} />}
  </div>
}
