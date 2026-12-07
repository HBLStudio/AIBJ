import { useRef, useState, type DragEvent, type ClipboardEvent } from 'react'
import { ClipboardPaste, FileSpreadsheet, UploadCloud } from 'lucide-react'
import { excelFileFromClipboard } from './excelClipboard'

type Props = {
  onFile: (file: File) => void | Promise<void>
  disabled?: boolean
  accept?: string
  variant?: 'default' | 'prominent'
}

export function ExcelPasteArea({ onFile, disabled = false, accept = '.xlsx,.xls', variant = 'default' }: Props) {
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const [reading, setReading] = useState(false)
  const readingRef = useRef(false)
  const loadFile = async (file?: File) => {
    if (!file || disabled || readingRef.current) return
    readingRef.current = true
    setReading(true)
    setError('')
    try { await onFile(file) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Excel 文件处理失败，请重试。') }
    finally { readingRef.current = false; setReading(false) }
  }
  const handlePaste = async (event: ClipboardEvent<HTMLDivElement>) => {
    event.preventDefault()
    event.stopPropagation()
    if (disabled || readingRef.current) return
    try { await loadFile(excelFileFromClipboard(event.clipboardData)) }
    catch (reason) { setError(reason instanceof Error ? reason.message : '读取剪贴板文件失败。') }
  }
  const handleDrop = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    if (disabled || readingRef.current) return
    try { await loadFile(excelFileFromClipboard(event.dataTransfer)) }
    catch (reason) { setError(reason instanceof Error ? reason.message : '读取拖放文件失败。') }
  }
  const busy = disabled || reading
  if (variant === 'prominent') return <div
    role="group"
    aria-label="Excel 文件上传"
    tabIndex={busy ? -1 : 0}
    onPaste={(event) => { void handlePaste(event) }}
    onDragOver={(event) => event.preventDefault()}
    onDrop={(event) => { void handleDrop(event) }}
    className={`flex min-h-44 w-full items-center justify-center rounded-lg border border-dashed px-4 py-5 text-center transition-colors ${busy ? 'border-[#c9e5da] bg-brand-surface opacity-70' : 'border-[#8fc9b4] bg-[#eaf8f1] hover:bg-[#e3f5ec] focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20'}`}
  >
    <div className="w-full">
      <div className="flex items-center justify-center gap-2 text-[#4aa183]"><FileSpreadsheet size={23} /><ClipboardPaste size={23} /></div>
      <p className="mt-2 font-semibold text-brand-ink">选择或粘贴 Excel 文件</p>
      <p className="mt-1 text-xs text-muted">每行一张生产单，产品图片请嵌入“产品图片”列，最多 100 行</p>
      <button type="button" disabled={busy} onClick={() => input.current?.click()} className="mt-3 inline-flex h-9 items-center gap-2 rounded-md bg-brand px-3 text-sm font-semibold text-white transition-colors hover:bg-brand/90 disabled:cursor-not-allowed disabled:opacity-60">
        <FileSpreadsheet size={16} />
        {reading ? '正在读取 Excel 文件…' : '选择 Excel 文件'}
      </button>
      <input ref={input} aria-label="选择 Excel 文件" type="file" accept={accept} className="hidden" disabled={busy} onChange={(event) => { void loadFile(event.target.files?.[0]); event.currentTarget.value = '' }} />
      <p className="mt-2 text-xs text-subtle">鼠标移入框内后可直接按 Ctrl+V，也可拖放文件</p>
      {error && <p role="alert" className="mt-2 text-xs text-danger">{error}</p>}
    </div>
  </div>
  return <div
    role="group"
    aria-label="Excel 文件上传"
    tabIndex={busy ? -1 : 0}
    onPaste={(event) => { void handlePaste(event) }}
    onDragOver={(event) => event.preventDefault()}
    onDrop={(event) => { void handleDrop(event) }}
    className={`min-w-64 flex-1 rounded-md border border-dashed border-border bg-white px-3 py-2 ${busy ? 'opacity-60' : 'focus-within:border-brand focus:border-brand'}`}
  >
    <div className="flex min-h-10 flex-wrap items-center gap-3">
      <UploadCloud size={18} className="shrink-0 text-brand" />
      <p className="min-w-0 flex-1 text-sm text-muted">{reading ? '正在读取 Excel 文件…' : '粘贴 Excel 文件到此处，或点击选择文件'}</p>
      <button type="button" disabled={busy} onClick={() => input.current?.click()} className="inline-flex h-9 shrink-0 items-center gap-2 rounded-md bg-brand px-3 text-sm font-semibold text-white hover:bg-brand/90 disabled:cursor-not-allowed disabled:opacity-60">
        <FileSpreadsheet size={16} />
        选择 Excel 文件
      </button>
      <input ref={input} aria-label="选择 Excel 文件" type="file" accept={accept} className="hidden" disabled={busy} onChange={(event) => { void loadFile(event.target.files?.[0]); event.currentTarget.value = '' }} />
    </div>
    {error && <p role="alert" className="mt-1 text-xs text-danger">{error}</p>}
  </div>
}
