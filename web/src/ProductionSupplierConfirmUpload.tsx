import { useEffect, useId, useMemo, useRef, type ClipboardEvent } from 'react'
import { ImagePlus, Trash2 } from 'lucide-react'
import { UiButton } from './UiButton'

export function ProductionSupplierConfirmUpload({
  files,
  disabled,
  onChange,
  label = '供应商确认聊天截图',
}: {
  files: File[]
  disabled?: boolean
  onChange: (next: File[]) => void
  label?: string
}) {
  const inputId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const previews = useMemo(
    () => files.map((file) => ({ file, url: URL.createObjectURL(file) })),
    [files],
  )
  useEffect(() => () => {
    for (const item of previews) URL.revokeObjectURL(item.url)
  }, [previews])

  const addFiles = (incoming: FileList | File[]) => {
    const valid = Array.from(incoming).filter((file) => file.type.startsWith('image/'))
    if (!valid.length) return
    onChange([...files, ...valid].slice(0, 10))
  }

  const handlePaste = (event: ClipboardEvent<HTMLDivElement>) => {
    if (disabled) return
    const pasted: File[] = []
    for (const item of Array.from(event.clipboardData?.items ?? [])) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile()
        if (file) pasted.push(file)
      }
    }
    if (pasted.length) {
      event.preventDefault()
      addFiles(pasted)
    }
  }

  return (
    <div
      className="space-y-3 rounded-panel border border-border bg-surface-muted/40 p-3.5"
      onPaste={handlePaste}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm font-medium text-ink">
          {label} <span className="text-danger">*</span>
        </div>
        <div className="flex items-center gap-2">
          <input
            ref={inputRef}
            id={inputId}
            type="file"
            accept="image/*"
            multiple
            disabled={disabled}
            className="sr-only"
            onChange={(event) => {
              if (event.target.files?.length) addFiles(event.target.files)
              event.target.value = ''
            }}
          />
          <UiButton
            type="button"
            size="sm"
            icon={ImagePlus}
            disabled={disabled || files.length >= 10}
            onClick={() => inputRef.current?.click()}
          >
            选择截图
          </UiButton>
        </div>
      </div>
      <p className="text-xs leading-5 text-muted">
        必填：请上传供应商已确认收到通知的聊天截图（仅支持图片，最多 10 张；点击此处后可直接按 Ctrl+V 粘贴截图）。
      </p>
      {previews.length > 0 ? (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {previews.map((item, index) => (
            <div key={`${item.file.name}-${item.file.size}-${index}`} className="group relative overflow-hidden rounded-control border border-border bg-surface">
              <img
                src={item.url}
                alt={`供应商确认截图 ${index + 1}`}
                className="h-28 w-full object-cover"
              />
              <div className="flex items-center justify-between gap-1 border-t border-border px-2 py-1 text-xs text-muted">
                <span className="truncate" title={item.file.name}>{item.file.name}</span>
                <button
                  type="button"
                  aria-label={`移除截图 ${index + 1}`}
                  disabled={disabled}
                  onClick={() => onChange(files.filter((_, i) => i !== index))}
                  className="shrink-0 rounded p-0.5 text-danger hover:bg-danger-surface disabled:opacity-50"
                >
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div
          role="button"
          tabIndex={disabled ? -1 : 0}
          onClick={() => { if (!disabled) inputRef.current?.click() }}
          onKeyDown={(event) => {
            if (!disabled && (event.key === 'Enter' || event.key === ' ')) {
              event.preventDefault()
              inputRef.current?.click()
            }
          }}
          className="flex min-h-20 cursor-pointer flex-col items-center justify-center gap-1 rounded-control border border-dashed border-border-strong bg-surface px-3 py-4 text-center text-xs text-muted transition hover:border-brand hover:text-brand"
        >
          <span>点击选择供应商确认聊天截图，或在此处按 Ctrl+V 粘贴</span>
        </div>
      )}
    </div>
  )
}
