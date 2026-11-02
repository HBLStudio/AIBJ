import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Download, Upload, X } from 'lucide-react'
import { ApiError, requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { UiButton } from './UiButton'
import { resolveSupplierImportRows, type SupplierImportRow, type SupplierImportResult } from '../../shared/supplier-roster-import'
import type { PurchaserDirectory } from './usePurchaserPeople'

export function SupplierRosterImport({ disabled, onImported }: { disabled: boolean; onImported: () => void }) {
  const [open, setOpen] = useState(false)
  return <>
    <UiButton type="button" size="md" disabled={disabled} onClick={() => setOpen(true)}><Upload size={15} />Excel 导入</UiButton>
    {open && <SupplierImportDialog onClose={() => setOpen(false)} onImported={onImported} />}
  </>
}

function SupplierImportDialog({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const [rows, setRows] = useState<SupplierImportRow[]>([])
  const [results, setResults] = useState<SupplierImportResult[]>([])
  const [error, setError] = useState<string | null>(null)
  const [fileName, setFileName] = useState('')
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const triggerRef = useRef(document.activeElement)
  useEffect(() => {
    inputRef.current?.focus()
    const trigger = triggerRef.current
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyRef.current) onClose()
      if (event.key !== 'Tab') return
      const dialog = inputRef.current?.closest('[role="dialog"]')
      const nodes = dialog?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled)')
      if (!nodes?.length) return
      const first = nodes[0]!, last = nodes[nodes.length - 1]!
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('keydown', onKey); if (trigger instanceof HTMLElement) trigger.focus() }
  }, [onClose])

  const read = async (file: File) => {
    if (busyRef.current) return
    busyRef.current = true; setBusy(true); setError(null); setRows([]); setResults([]); setFileName(file.name)
    try {
      const { parseSupplierImportFile } = await import('./supplierRosterExcelImport')
      const parsed = await parseSupplierImportFile(file)
      const directory = await requestJson<PurchaserDirectory>('/api/data/purchasers')
      resolveSupplierImportRows(parsed, directory.users)
      setRows(parsed)
    } catch (reason) { setError(readableApiError(reason, '文件读取失败，请重试。')) }
    finally { busyRef.current = false; setBusy(false) }
  }
  const pending = rows.filter((row) => !results.some((result) => result.rowNumber === row.rowNumber && result.status !== 'failed'))
  const submit = async () => {
    if (busyRef.current || !pending.length) return
    busyRef.current = true; setBusy(true); setError(null)
    try {
      // Small requests fit the existing API timeout and expose progress for large files.
      for (let offset = 0; offset < pending.length; offset += 10) {
        const response = await requestJson<{ results: SupplierImportResult[] }>('/api/data/suppliers/import', {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows: pending.slice(offset, offset + 10) }),
        })
        setResults((current) => [...current.filter((item) => !response.results.some((next) => next.rowNumber === item.rowNumber)), ...response.results])
      }
    } catch (reason) {
      setError(reason instanceof ApiError && reason.code === 'supplier_import_invalid' && reason.details ? reason.details : readableApiError(reason, '导入中断，请重试未完成行；已保存的数据会保留，相同记录自动跳过。'))
    } finally { busyRef.current = false; setBusy(false); onImported() }
  }
  const count = (status: SupplierImportResult['status']) => results.filter((row) => row.status === status).length
  return createPortal(<div className="ui-overlay fixed inset-0 z-[120] grid place-items-center p-4" onMouseDown={(event) => { if (event.target === event.currentTarget && !busyRef.current) onClose() }}>
    <section role="dialog" aria-modal="true" aria-labelledby="supplier-import-title" className="ui-dialog flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-[#dce5e6] bg-white shadow-2xl">
      <header className="flex items-center justify-between border-b px-5 py-4"><h2 id="supplier-import-title" className="font-semibold">供应商花名册 · Excel 导入</h2><button type="button" aria-label="关闭导入" disabled={busy} onClick={onClose}><X size={18} /></button></header>
      <div className="min-h-0 space-y-4 overflow-auto p-5">
        <p className="text-sm text-[#607078]">下载模板，填写供应商名称、采购员完整姓名。每次最多 200 行。只新增供应商；已有相同供应商和采购员自动跳过，采购员不同则提示冲突。修改现有数据请在列表操作。</p>
        <a className="inline-flex items-center gap-1 text-sm text-[#087f68] underline" href="/供应商花名册导入模板.xlsx" download><Download size={15} />下载 Excel 模板</a>
        <label className="block text-sm">选择 Excel 文件<input ref={inputRef} aria-label="选择供应商 Excel 文件" className="mt-2 block w-full rounded border p-2" type="file" accept=".xlsx" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void read(file) }} /></label>
        {fileName && <p className="break-all text-sm text-[#607078]">已选择：{fileName}</p>}
        {error && <p role="alert" className="whitespace-pre-wrap text-sm text-danger">{error}</p>}
        {rows.length > 0 && <>
          <p role="status" aria-live="polite" className="text-sm">共 {rows.length} 行；已新增 {count('created')} 行，已跳过 {count('existing')} 行，失败 {count('failed')} 行，待处理 {rows.length - results.length} 行。</p>
          <div className="max-h-[38vh] overflow-auto rounded border"><table className="w-full text-left text-sm"><thead className="sticky top-0 bg-[#edf6ef]"><tr>{['Excel 行', '供应商名称', '采购员', '结果'].map((label) => <th key={label} className="p-2">{label}</th>)}</tr></thead><tbody>{rows.map((row) => {
            const result = results.find((item) => item.rowNumber === row.rowNumber)
            return <tr key={row.rowNumber} className="border-t"><td className="p-2">{row.rowNumber}</td><td className="break-all p-2">{row.supplierName}</td><td className="p-2">{row.purchaser}</td><td className={'p-2 ' + (result?.status === 'failed' ? 'text-danger' : '')}>{result?.message || '待导入'}</td></tr>
          })}</tbody></table></div>
        </>}
      </div>
      <footer className="flex justify-end gap-2 border-t p-4"><UiButton type="button" disabled={busy} onClick={onClose}>关闭</UiButton><UiButton type="button" variant="primary" disabled={busy || !pending.length} onClick={() => void submit()}>{busy ? '处理中…' : results.length ? '重试未完成行' : '确认导入'}</UiButton></footer>
    </section>
  </div>, document.body)
}
