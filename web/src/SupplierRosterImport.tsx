import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertCircle, CheckCircle2, Download, FileSpreadsheet, LoaderCircle, Upload, X } from 'lucide-react'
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
  const [dragging, setDragging] = useState(false)
  const busyRef = useRef(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const triggerRef = useRef(document.activeElement)
  useEffect(() => {
    inputRef.current?.closest('[role="dialog"]')?.querySelector<HTMLButtonElement>('[data-upload-trigger]')?.focus()
    const trigger = triggerRef.current
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyRef.current) onClose()
      if (event.key !== 'Tab') return
      const dialog = inputRef.current?.closest('[role="dialog"]')
      const nodes = Array.from(dialog?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled)') ?? []).filter((node) => node.getClientRects().length > 0)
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
    <section role="dialog" aria-modal="true" aria-labelledby="supplier-import-title" aria-describedby="supplier-import-description" aria-busy={busy} className="ui-dialog flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#dce5e6] bg-white shadow-2xl">
      <header className="flex items-start justify-between gap-4 border-b border-[#e6eded] px-6 py-5">
        <div className="flex items-center gap-3"><span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#e9f5f1] text-[#087f68]"><FileSpreadsheet size={23} /></span><div><h2 id="supplier-import-title" className="text-base font-semibold text-[#1d3334]">供应商花名册 · Excel 导入</h2><p id="supplier-import-description" className="mt-1 text-xs text-[#718185]">上传文件，核对预览后导入供应商资料</p></div></div>
        <button type="button" className="rounded-lg p-2 text-[#718185] hover:bg-[#f0f5f4] focus-visible:outline-2 focus-visible:outline-[#087f68]" aria-label="关闭导入" disabled={busy} onClick={onClose}><X size={18} /></button>
      </header>
      <div className="min-h-0 space-y-5 overflow-auto px-6 py-5">
        <div className="flex items-center gap-2 text-xs" aria-label="导入步骤">{['准备文件', '预览核对', '完成导入'].map((step, index) => <div key={step} className={'flex flex-1 items-center gap-2 rounded-lg px-3 py-2.5 ' + ((index === 0 && !rows.length) || (index === 1 && rows.length > 0 && pending.length > 0) || (index === 2 && results.length > 0 && !pending.length) ? 'bg-[#e9f5f1] font-medium text-[#087f68]' : 'bg-[#f6f8f8] text-[#7b898c]')}><span className="grid h-5 w-5 shrink-0 place-items-center rounded-full border border-current text-[10px]">{index + 1}</span>{step}</div>)}</div>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#e2eaea] bg-[#f8faf9] p-4"><div><p className="text-sm font-medium text-[#2d4546]">使用标准模板，更快完成导入</p><p className="mt-1 text-xs text-[#718185]">三列：供应商唯一编号（新增留空）、供应商名称、采购员完整姓名 · 每次最多 200 行</p></div><a className="inline-flex items-center gap-1.5 rounded-lg border border-[#b9d9d0] bg-white px-3 py-2 text-xs font-medium text-[#087f68] hover:bg-[#edf7f3]" href="/供应商花名册导入模板.xlsx" download><Download size={14} />下载 Excel 模板</a></div>
        <div onDragOver={(event) => { event.preventDefault(); if (!busy) setDragging(true) }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); const file = event.dataTransfer.files[0]; if (file && !busy) void read(file) }} className={'flex items-center gap-3 rounded-xl border-2 border-dashed px-5 text-center transition-colors ' + (fileName ? 'flex-row py-4 text-left ' : 'flex-col py-7 ') + (dragging ? 'border-[#087f68] bg-[#e9f5f1]' : 'border-[#cbded8] bg-[#fbfdfc]')}>
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-[#eaf4ef] text-[#087f68]">{busy ? <LoaderCircle size={24} className="animate-spin" /> : fileName ? <FileSpreadsheet size={24} /> : <Upload size={24} />}</span>
          <div className={fileName ? 'min-w-0 flex-1' : ''}><p className="max-w-full break-all text-sm font-medium text-[#2d4546]">{fileName || '将 Excel 文件拖到这里'}</p><p className="mt-1.5 text-xs text-[#7b898c]">{busy ? '正在处理，请稍候…' : fileName ? '导入前请核对下方预览' : '支持 .xlsx 格式，也可以点击下方按钮选择'}</p></div>
          <UiButton type="button" data-upload-trigger className={fileName ? 'shrink-0' : 'mt-1'} disabled={busy} onClick={() => inputRef.current?.click()}>{fileName ? '重新选择文件' : '选择 Excel 文件'}</UiButton>
          <input ref={inputRef} aria-label="选择供应商 Excel 文件" className="hidden" type="file" accept=".xlsx" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void read(file) }} />
        </div>
        <p className="flex items-start gap-2 text-xs leading-5 text-[#718185]"><AlertCircle size={15} className="mt-0.5 shrink-0" /><span>此入口仅新增供应商；已有档案请填写唯一编号核对，相同资料自动跳过。编号与名称不符或历史同名存在歧义时会提示处理；修改资料请在列表操作。</span></p>
        {error && <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-danger"><AlertCircle size={17} className="mt-0.5 shrink-0" /><p className="whitespace-pre-wrap">{error}</p></div>}
        {rows.length > 0 && <>
          <div role="status" aria-live="polite" className="rounded-xl border border-[#dce9e4] bg-[#f3f9f6] p-3 text-xs leading-6 text-[#36574c]"><p className="flex items-center gap-2"><CheckCircle2 size={15} />共 {rows.length} 行；已新增 {count('created')} 行，已跳过 {count('existing')} 行，失败 {count('failed')} 行，待处理 {rows.length - results.length} 行。</p><div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#deebe5]"><div className="h-full rounded-full bg-[#087f68] transition-all" style={{ width: `${results.length / rows.length * 100}%` }} /></div></div>
          <div className="max-h-[32vh] overflow-auto rounded-xl border border-[#e2eaea]"><table className="w-full text-left text-xs"><thead className="sticky top-0 bg-[#f1f6f4] text-[#5c7270]"><tr>{['Excel 行', '供应商唯一编号', '供应商名称', '采购员', '结果'].map((label) => <th key={label} className="whitespace-nowrap px-3 py-3 font-medium">{label}</th>)}</tr></thead><tbody>{rows.map((row) => {
            const result = results.find((item) => item.rowNumber === row.rowNumber)
            return <tr key={row.rowNumber} className="border-t border-[#edf1ef] hover:bg-[#f8fbf9]"><td className="px-3 py-3 text-[#8b9996]">{row.rowNumber}</td><td className="whitespace-nowrap px-3 py-3">{row.supplierCode || '新增后自动生成'}</td><td className="min-w-36 break-all px-3 py-3 text-[#2d4546]">{row.supplierName}</td><td className="whitespace-nowrap px-3 py-3">{row.purchaser}</td><td className={'px-3 py-3 ' + (result?.status === 'failed' ? 'text-danger' : result ? 'text-[#087f68]' : 'text-[#8b9996]')}>{result?.message || '待导入'}</td></tr>
          })}</tbody></table></div>
        </>}
      </div>
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[#e6eded] bg-[#fafcfb] px-6 py-4"><span className="text-xs text-[#7b898c]">{busy ? '正在保存，请勿关闭窗口' : rows.length ? `已准备 ${pending.length} 行待导入数据` : '选择文件后可预览并确认导入'}</span><div className="flex gap-2"><UiButton type="button" disabled={busy} onClick={onClose}>关闭</UiButton><UiButton type="button" variant="primary" disabled={busy || !pending.length} onClick={() => void submit()}>{busy && <LoaderCircle size={14} className="animate-spin" />}{busy ? '处理中…' : results.length ? '重试未完成行' : '确认导入'}</UiButton></div></footer>
    </section>
  </div>, document.body)
}
