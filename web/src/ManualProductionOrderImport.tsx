import { useState } from 'react'
import { FileSpreadsheet, X } from 'lucide-react'
import { parseManualProductionOrders, type ManualProductionOrderRow } from './manualProductionOrderImportCore'
import { downloadStaticFile } from './downloadFile'
import { requestJsonWithIdempotency } from './apiClient'
import { draftImageToUploadFile } from './quoteSubmissionImages'
import { UiButton } from './UiButton'
import { ProductionCreateModeSwitch } from './ProductionCreateModeSwitch'
import { readableProductionOrderError } from './productionOrderErrors'
import { ExcelPasteArea } from './ExcelPasteArea'

export function ManualProductionOrderImport({ onClose, onCreated, onSwitchToManual }: { onClose: () => void; onCreated: () => void; onSwitchToManual?: () => void }) {
  const [rows, setRows] = useState<ManualProductionOrderRow[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [results, setResults] = useState<Array<{ row: number; sku: string; ok: boolean; message: string }>>([])
  const selectFile = async (file?: File) => {
    if (!file) return
    setBusy(true); setError(''); setResults([])
    try { setRows(await parseManualProductionOrders(file)) }
    catch (reason) { setRows([]); setError(reason instanceof Error ? reason.message : 'Excel 解析失败。') }
    finally { setBusy(false) }
  }
  const submit = async () => {
    if (busy || !rows.length) return
    setBusy(true); setError('')
    const next: typeof results = [...results]
    try {
      const pendingRows = rows.filter((row) => !next.some((result) => result.row === row.rowNumber && result.ok))
      for (const row of pendingRows) {
        try {
          const form = new FormData()
          const { image, rowNumber, ...fields } = row
          form.append('payload', JSON.stringify(fields))
          const imageFile = await draftImageToUploadFile(image, image.name || `row-${rowNumber}.png`)
          form.append('productImages', imageFile, image.name || imageFile.name)
          await requestJsonWithIdempotency('/api/production-workspace', { method: 'POST', headers: { 'Idempotency-Key': row.idempotencyKey }, body: form })
          const success = { row: row.rowNumber, sku: row.sku, ok: true, message: '已创建' }
          const existingIndex = next.findIndex((result) => result.row === row.rowNumber)
          if (existingIndex >= 0) next[existingIndex] = success
          else next.push(success)
        } catch (reason) {
          const failure = { row: row.rowNumber, sku: row.sku, ok: false, message: readableProductionOrderError(reason, '生产单创建失败，请稍后重试。') }
          const existingIndex = next.findIndex((result) => result.row === row.rowNumber)
          if (existingIndex >= 0) next[existingIndex] = failure
          else next.push(failure)
        }
        setResults([...next])
      }
      if (pendingRows.some((row) => next.some((result) => result.row === row.rowNumber && result.ok))) onCreated()
    } finally { setBusy(false) }
  }
  return <div className="ui-overlay fixed inset-0 z-40 grid place-items-center p-4"><section role="dialog" aria-modal="true" aria-labelledby="manual-import-title" className="ui-dialog flex max-h-[min(850px,calc(100vh-32px))] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-border bg-white shadow-xl">
    <header className="flex items-center justify-between border-b border-border px-5 py-4"><div className="flex flex-wrap items-center gap-4"><h2 id="manual-import-title" className="text-lg font-semibold">新建生产单</h2>{onSwitchToManual && <ProductionCreateModeSwitch bulk={true} onSwitch={onSwitchToManual} disabled={busy} />}</div><button type="button" aria-label="关闭弹窗" disabled={busy} onClick={onClose}><X size={18}/></button></header>
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
      <div className="rounded-lg border border-border bg-surface-muted p-4"><div className="flex flex-wrap items-stretch gap-3"><ExcelPasteArea variant="prominent" disabled={busy} accept=".xlsx" onFile={selectFile} /><UiButton disabled={busy} icon={FileSpreadsheet} className="shrink-0 self-center" onClick={() => { void downloadStaticFile('/手工生产单导入模板.xlsx', '手工生产单导入模板.xlsx').catch((reason) => setError(reason instanceof Error ? reason.message : '模板下载失败，请重试。')) }}>下载模板</UiButton></div></div>
      {error && <p role="alert" className="rounded-md bg-danger-surface p-3 text-sm text-danger">{error}</p>}
      {rows.length > 0 && <><p className="text-sm">已解析 {rows.length} 行，必填/字段格式校验通过；提交时逐行创建，失败行可查看原因。</p><div className="overflow-auto rounded-md border border-border"><table className="w-full text-left text-sm"><thead><tr>{['Excel 行','SKU','订单类型','下单数量','产品图','结果'].map((label) => <th key={label} className="border-b px-3 py-2">{label}</th>)}</tr></thead><tbody>{rows.map((row) => { const result = results.find((item) => item.row === row.rowNumber); return <tr key={row.rowNumber}><td className="border-b px-3 py-2">{row.rowNumber}</td><td className="border-b px-3 py-2">{row.sku}</td><td className="border-b px-3 py-2">{row.orderType}</td><td className="border-b px-3 py-2">{row.orderQuantity}</td><td className="border-b px-3 py-2">有</td><td className={`border-b px-3 py-2 ${result?.ok ? 'text-brand' : result ? 'text-danger' : 'text-muted'}`}>{result ? result.message : '待提交'}</td></tr> })}</tbody></table></div></>}
    </div><footer className="flex justify-end gap-2 border-t border-border px-5 py-4"><UiButton disabled={busy} onClick={onClose}>关闭</UiButton><UiButton variant="primary" disabled={!rows.length || busy || rows.every((row) => results.some((item) => item.row === row.rowNumber && item.ok))} onClick={() => void submit()}>{busy ? '逐行创建中…' : results.some((item) => item.ok) ? '重试失败行' : '批量创建'}</UiButton></footer>
  </section></div>
}
