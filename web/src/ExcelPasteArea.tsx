import { useRef, useState, type DragEvent, type ClipboardEvent } from 'react'
import { FileSpreadsheet, UploadCloud } from 'lucide-react'
import { excelFileFromClipboard } from './excelClipboard'

type Props = {
  onFile: (file: File) => void | Promise<void>
  disabled?: boolean
  accept?: string
}

export function ExcelPasteArea({ onFile, disabled = false, accept = '.xlsx,.xls' }: Props) {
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
