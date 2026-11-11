import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import type { ProductionClipboardData } from './productionClipboardData'
import { createProductionImageExcelClient, type ProductionImageExcelClient } from './productionImageExcelClient'

export function ProductionImageExcelFallback({ onResolve, disabled = false }: {
  onResolve: (data: ProductionClipboardData) => void
  disabled?: boolean
}) {
  const ids = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const session = useRef<ProductionImageExcelClient | null>(null)
  const disabledNow = useRef(disabled)
  const [fileName, setFileName] = useState('')
  const [sheets, setSheets] = useState<string[]>([])
  const [sheet, setSheet] = useState('')
  const [region, setRegion] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => { disabledNow.current = disabled }, [disabled])
  useEffect(() => () => { session.current?.close(); session.current = null }, [])

  function cancel() {
    session.current?.close()
    session.current = null
    setBusy(false)
    dialog.current?.close()
    if (input.current) input.current.value = ''
    trigger.current?.focus()
  }

  async function choose(file: File) {
    if (disabledNow.current) return
    session.current?.close()
    session.current = null
    setFileName(file.name); setSheets([]); setSheet(''); setRegion(''); setError(''); setBusy(true)
    if (!dialog.current?.open) dialog.current?.showModal()
    let current: ProductionImageExcelClient | undefined
    try {
      current = createProductionImageExcelClient()
      session.current = current
      const names = await current.open(file)
      if (session.current !== current) return
      setSheets(names)
    } catch (error) {
      if (current && session.current !== current) return
      setError(error instanceof Error ? error.message : '原Excel读取失败，请重新选择文件。')
    } finally {
      if (!current || session.current === current) setBusy(false)
    }
  }

  async function resolve(event: FormEvent) {
    event.preventDefault()
    const current = session.current
    if (!current || busy || disabledNow.current || !sheet || !region.trim()) return
    setBusy(true); setError('')
    try {
      const data = await current.readRegion(sheet, region.trim())
      if (session.current !== current) return
      if (disabledNow.current) { setError('当前暂不能粘贴，请关闭窗口后重新选择。'); return }
      onResolve({ ...data, imageMode: 'replace' })
      cancel()
    } catch (error) {
      if (session.current === current) setError(error instanceof Error ? error.message : '图片读取失败，请核对区域后重试。')
    } finally {
      if (session.current === current) setBusy(false)
    }
  }

  const fieldClass = 'w-full rounded-control border border-border bg-surface px-3 py-2 text-sm'
  return <>
    <button ref={trigger} data-production-excel-trigger type="button" disabled={disabled} className="rounded-control border border-border px-3 py-1.5 text-sm disabled:opacity-50" onClick={() => input.current?.click()}>从原Excel读取图片</button>
    <input ref={input} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" aria-label="选择原Excel文件" className="hidden" disabled={disabled} onChange={(event) => {
      const file = event.currentTarget.files?.[0]
      event.currentTarget.value = ''
      if (file) void choose(file)
    }} />
    <dialog ref={dialog} aria-labelledby={`${ids}-title`} aria-describedby={`${ids}-help`} onCancel={(event) => { event.preventDefault(); cancel() }} className="m-auto max-h-[90vh] w-[min(32rem,calc(100vw-2rem))] overflow-auto rounded-xl border border-border bg-surface p-5 text-text shadow-xl backdrop:bg-black/40">
      <form onSubmit={(event) => { void resolve(event) }} aria-busy={busy} className="space-y-4">
        <h2 id={`${ids}-title`} className="text-base font-semibold">从原Excel读取图片</h2>
        <p id={`${ids}-help`} className="text-sm leading-6">选择原文件中的工作表，并填写准确区域，例如 A1:B4。空格保留位置，同格多图作为一组；跨行或跨列图片会提示核对。读取后进入覆盖对应关系预览，确认后仍需按原流程保存修改。</p>
        <div className="flex items-start justify-between gap-3 text-sm">
          <span className="min-w-0 break-all">{fileName}</span>
          <button type="button" className="shrink-0 underline disabled:opacity-50" disabled={busy || disabled} onClick={() => input.current?.click()}>重新选择文件</button>
        </div>
        <div>
          <label htmlFor={`${ids}-sheet`} className="mb-1 block text-sm">工作表</label>
          <select id={`${ids}-sheet`} className={fieldClass} required value={sheet} disabled={busy || disabled || !sheets.length} onChange={(event) => { setSheet(event.target.value); setError('') }}>
            <option value="">请选择工作表</option>
            {sheets.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={`${ids}-region`} className="mb-1 block text-sm">Excel区域</label>
          <input id={`${ids}-region`} className={fieldClass} required value={region} placeholder="例如 A1:B4" autoComplete="off" spellCheck={false} disabled={busy || disabled} aria-describedby={`${ids}-limits`} onChange={(event) => { setRegion(event.target.value); setError('') }} />
          <p id={`${ids}-limits`} className="mt-1 text-xs leading-5">仅支持 .xlsx；每次最多200行、10000格；同格图片合计最多16MB；原文件最多128MB。</p>
        </div>
        {busy && <p role="status" className="text-sm">正在读取原Excel，可随时取消…</p>}
        {error && <p role="alert" className="break-words text-sm text-red-700">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="rounded-control border border-border px-3 py-2 text-sm" onClick={cancel}>取消</button>
          <button type="submit" disabled={busy || disabled || !sheet || !region.trim()} className="rounded-control border border-border px-3 py-2 text-sm disabled:opacity-50">读取并预览对应关系</button>
        </div>
      </form>
    </dialog>
  </>
}
