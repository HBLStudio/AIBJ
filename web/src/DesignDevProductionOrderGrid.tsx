import { useEffect, useRef, useState, type ClipboardEvent } from 'react'
import { Download, Plus, Upload } from 'lucide-react'
import type { ExcelProductionOrderOrigin, ImportedDesignDevOrder } from './designDevImport'
import { DESIGN_DEV_TEMPLATE_PATH, QUOTER_TEMPLATE_PATH, parseDesignDevOrders, releaseDesignDevOrders } from './designDevImport'
import { downloadStaticFile } from './downloadFile'
import { MAX_EXCEL_IMPORT_BYTES, excelImportFileTooLargeMessage } from '../../shared/upload-limits'
import type { ProductionOrderFile } from './ProductionOrderDialog'
import { designDevProductionOrderOrigin } from './designDevProductionOrderOrigin'
import { clipboardImageFilesByCell, parseClipboardHtmlTable } from './clipboardImageGrid'
import { UiButton } from './UiButton'
import { ProductionOrderGridTable } from './ProductionOrderGridTable'
import { ProductionGridColumnSettings } from './ProductionGridColumnSettings'
import { appendImportedProductionRows, fillGridDown, GRID_MAX_ROWS, newGridRow, parseGridClipboard, updateGridCell, validateGridAttachments, type GridField, type GridRow } from './productionOrderGridModel'
import { pasteProductionGridClipboard } from './productionGridClipboard'
import { importedLaborRows, laborEntryColumns, laborEntryRequiredFields, laborOrdersFromRows, readLaborEntryColumnOrder, saveLaborEntryColumnOrder } from './laborEntryGridModel'
import { productionGridExitSummary, type GridExitSummary } from './gridExitSummary'

export function DesignDevProductionOrderGrid({ allowedOrigins, roleCodes, onSubmit, onCancel, disabled = false, onBusyChange, onDraftChange }: {
  allowedOrigins: ExcelProductionOrderOrigin[]; roleCodes: string[]; onSubmit: (orders: ImportedDesignDevOrder[]) => void
  onCancel: () => void; disabled?: boolean; onBusyChange?: (busy: boolean) => void; onDraftChange?: (summary: GridExitSummary) => void
}) {
  const [origin, setOrigin] = useState(() => designDevProductionOrderOrigin(roleCodes, allowedOrigins))
  const [rows, setRows] = useState<GridRow[]>(() => [newGridRow()])
  useEffect(() => { onDraftChange?.(productionGridExitSummary(rows)) }, [rows, onDraftChange])
  const [columnOrder, setColumnOrder] = useState(() => readLaborEntryColumnOrder(origin))
  const [rowsToAdd, setRowsToAdd] = useState('1')
  const [rowHeight, setRowHeight] = useState(41)
  const [heightInput, setHeightInput] = useState('41')
  const [error, setError] = useState('')
  const [warning, setWarning] = useState('')
  const [working, setWorking] = useState(false)
  const workingRef = useRef(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const busy = disabled || working
  const columns = laborEntryColumns(origin, columnOrder)
  const remaining = GRID_MAX_ROWS - rows.length
  const run = async (action: () => Promise<void>) => {
    if (disabled || workingRef.current) return
    workingRef.current = true; setWorking(true); onBusyChange?.(true); setError('')
    try { await action() }
    catch (reason) { setError(reason instanceof Error ? reason.message : '操作失败，请重试。') }
    finally { workingRef.current = false; setWorking(false); onBusyChange?.(false) }
  }
  const download = () => run(() => downloadStaticFile(origin === 'design_dev' ? DESIGN_DEV_TEMPLATE_PATH : QUOTER_TEMPLATE_PATH,
    origin === 'design_dev' ? '设计开发工费单模板.xlsx' : '报价员工费单模板.xlsx'))
  const importFile = (file: File) => run(async () => {
    if (!file.name.toLowerCase().endsWith('.xlsx')) throw new Error('仅支持 .xlsx 文件。')
    if (file.size > MAX_EXCEL_IMPORT_BYTES) throw new Error(excelImportFileTooLargeMessage())
    const parsed = await parseDesignDevOrders(file)
    try {
      const importedOrigin = parsed.orders[0]?.origin
      if (!importedOrigin || !allowedOrigins.includes(importedOrigin)) throw new Error('模板与当前身份不匹配，请下载当前身份的工费单模板。')
      if (importedOrigin !== origin && rows.some((row) => row.sku || row.attachments?.length)) throw new Error('请先清空当前表格，再导入另一身份的模板。')
      const next = appendImportedProductionRows(rows, await importedLaborRows(parsed.orders))
      setRows(next); setOrigin(importedOrigin)
      if (importedOrigin !== origin) setColumnOrder(readLaborEntryColumnOrder(importedOrigin))
      setWarning(parsed.warnings.join('\n'))
    } finally { releaseDesignDevOrders(parsed.orders) }
  })
  const addRows = () => {
    if (busy) return
    const count = Number(rowsToAdd)
    if (!/^\d+$/.test(rowsToAdd) || !Number.isSafeInteger(count) || count < 1 || count > remaining) { setError(`请输入 1 到 ${remaining} 之间的整数行数（最多 ${GRID_MAX_ROWS} 行）。`); return }
    setRows((current) => [...current, ...Array.from({ length: count }, () => newGridRow())]); setError('')
  }
  const update = (id: string, key: GridField, value: string) => {
    if (!busy) {
      setRows((current) => current.map((row) => row.rowId === id ? updateGridCell(row, key, value) : row))
      setError('')
    }
  }
  const addFiles = (id: string, slot: ProductionOrderFile['slot'], files: File[]) => {
    if (busy) return
    const row = rows.find((row) => row.rowId === id)
    if (!row) return
    try {
      const attachments = [...(row.attachments ?? []), ...files.map((file) => ({ slot, file }))]
      validateGridAttachments(attachments)
      setRows((current) => current.map((row) => row.rowId === id ? { ...row, attachments } : row)); setError('')
    } catch (reason) { setError(reason instanceof Error ? reason.message : '附件添加失败。') }
  }
  const paste = (event: ClipboardEvent, row = 0, column = 0) => {
    if (busy) { event.preventDefault(); return }
    const html = event.clipboardData.getData('text/html'), text = event.clipboardData.getData('text/plain')
    const table = parseClipboardHtmlTable(html)
    const cells = table?.cells ?? (text ? parseGridClipboard(text) : null)
    const rawFiles = Array.from(event.clipboardData.files ?? [])
    const imageGrid = clipboardImageFilesByCell(event.clipboardData, table, cells?.length || 1, cells?.reduce((max, line) => Math.max(max, line.length), 0) || 1)
    if (!cells && !rawFiles.length) return
    if (!cells && rawFiles.length && !('slot' in (columns[column] ?? {}))) {
      event.preventDefault()
      setError(rawFiles.some((file) => /\.xlsx?$/i.test(file.name)) ? '请使用上方「导入 Excel」导入工作簿。' : '请先选中图片附件单元格，再粘贴图片。')
      return
    }
    if (event.target instanceof HTMLTextAreaElement && !text.includes('\t') && !table) return
    event.preventDefault()
    try { setRows(pasteProductionGridClipboard(rows, row, column, cells, imageGrid, rawFiles, origin, columnOrder, [], columns)); setError('') }
    catch (reason) { setError(reason instanceof Error ? reason.message : '粘贴失败，请检查区域。') }
  }
  const fill = (source: number, end: number, column: number) => {
    if (busy) return
    try { setRows(fillGridDown(rows, source, end, column, origin, columnOrder, columns)); setError('') }
    catch (reason) { setError(reason instanceof Error ? reason.message : '向下填充失败。') }
  }
  const submit = () => {
    if (busy) return
    const orders = laborOrdersFromRows(rows, origin)
    const missingType = origin === 'design_dev' ? orders.findIndex((order) => order.orderType !== '样品' && order.orderType !== '大货') : -1
    if (missingType >= 0) { setError(`第 ${missingType + 1} 行请选择订单类型「样品」或「大货」。`); return }
    const invalid = orders.findIndex((order) => !order.sku.trim() || (origin === 'design_dev' && !order.images.length && !order.packagingImages.length))
    if (invalid >= 0) { setError(origin === 'design_dev' ? `第 ${invalid + 1} 行请填写 SKU，并添加产品图或包装图。` : `第 ${invalid + 1} 行请填写 SKU。`); return }
    onSubmit(orders)
  }
  const setHeight = (value: number) => { setRowHeight(value); setHeightInput(String(value)) }
  return <>
    <div className="min-h-0 min-w-0 flex-1 space-y-3 overflow-auto p-5" onPaste={(event) => paste(event)}>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm text-[#42645a]">添加行数
          <input aria-label="添加行数" type="number" min={1} max={remaining} step={1} disabled={busy || !remaining} value={rowsToAdd}
            onChange={(event) => setRowsToAdd(event.target.value)} onPaste={(event) => event.stopPropagation()}
            onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addRows() } }}
            className="h-9 w-20 rounded-md border border-border bg-white px-2 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/15 disabled:bg-slate-50" />行
        </label>
        <UiButton icon={Plus} disabled={busy || !remaining} onClick={addRows}>添加</UiButton>
        <span className="text-xs text-muted">共 {rows.length} 行 / 最多 {GRID_MAX_ROWS} 行</span>
        <UiButton icon={Download} disabled={busy} onClick={() => void download()}>下载 Excel 模板</UiButton>
        <UiButton icon={Upload} disabled={busy} onClick={() => inputRef.current?.click()}>导入 Excel</UiButton>
        <input ref={inputRef} type="file" accept=".xlsx" aria-label="导入工费单 Excel" disabled={busy} className="hidden"
          onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (file) void importFile(file) }} />
        <ProductionGridColumnSettings role={origin} order={columnOrder} displayColumns={columns} defaultColumns={laborEntryColumns(origin)} disabled={busy}
          onChange={(order) => { setColumnOrder(order); if (!saveLaborEntryColumnOrder(origin, order)) setWarning('字段顺序已生效，但浏览器未能保存。') }} />
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2 text-sm text-[#42645a]">
          <span>行高</span><div role="group" aria-label="行高" className="flex overflow-hidden rounded-md border border-border">
            {([{ label: '低', height: 41 }, { label: '中', height: 81 }, { label: '高', height: 121 }]).map((option) => <button key={option.label} type="button" aria-pressed={rowHeight === option.height} disabled={busy}
              onClick={() => setHeight(option.height)} className={`h-9 w-11 border-r border-border last:border-r-0 disabled:opacity-50 ${rowHeight === option.height ? 'bg-[#e5f4ef] font-semibold text-brand' : 'bg-white hover:bg-[#f5f8f8]'}`}>{option.label}</button>)}
          </div>
          <label className="flex items-center gap-1 text-xs text-muted">自定义<input aria-label="自定义行高" type="number" min={41} max={200} step={1} value={heightInput} disabled={busy}
            onChange={(event) => { const value = event.target.value; setHeightInput(value); if (/^\d+$/.test(value) && Number(value) >= 41 && Number(value) <= 200) setRowHeight(Number(value)) }}
            onBlur={() => setHeightInput(String(rowHeight))} className="h-9 w-[68px] rounded-md border border-border bg-white px-2 text-sm text-[#2a3c45] outline-none focus:border-brand focus:ring-2 focus:ring-brand/15" />px</label>
        </div>
      </div>
      <p className="text-xs text-muted">{origin === 'design_dev' ? '填写 SKU，选择订单类型（样品／大货），添加产品图或包装图后创建工费单，进入报价处理，由本人提交老板审核；报价员为本人。' : '填写 SKU 后创建工费单，进入报价处理。'}其他字段选填。</p>
      {error && <p role="alert" className="whitespace-pre-line rounded bg-danger-surface p-2 text-sm text-danger">{error}</p>}
      {warning && <p role="status" className="whitespace-pre-line rounded bg-warning-surface p-2 text-sm text-warning">{warning}</p>}
      <ProductionOrderGridTable key={`${origin}:${columnOrder.join(',')}`} creationRole={origin} displayColumns={columns} requiredFields={laborEntryRequiredFields} requireProductImage={false}
        ariaLabel="工费单编辑表格" rows={rows} busy={busy} rowHeight={rowHeight} onUpdate={update} onFiles={addFiles}
        onRemoveFile={(id, index) => { if (!busy) setRows((current) => current.map((row) => row.rowId === id ? { ...row, attachments: row.attachments?.filter((_, i) => i !== index) } : row)) }}
        onDelete={(id) => { if (!busy) setRows((current) => current.filter((row) => row.rowId !== id)) }} onPaste={paste} onFill={fill} />
    </div>
    <footer className="flex shrink-0 justify-end gap-2 border-t border-border px-5 py-4"><UiButton disabled={busy} onClick={onCancel}>取消</UiButton><UiButton variant="primary" disabled={busy} onClick={submit}>{disabled ? '提交中…' : '提交工费单'}</UiButton></footer>
  </>
}
