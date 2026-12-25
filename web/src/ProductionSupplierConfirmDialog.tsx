import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { UiButton } from './UiButton'
import { ProductionSupplierConfirmUpload } from './ProductionSupplierConfirmUpload'

export function ProductionSupplierConfirmDialog({
  title,
  message,
  confirmLabel,
  variant = 'warning',
  requestReason,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  title: string
  message: string
  confirmLabel: string
  variant?: 'primary' | 'warning' | 'danger'
  requestReason?: string | null
  busy?: boolean
  error?: string | null
  onCancel: () => void
  onConfirm: (files: File[], note: string) => void | Promise<void>
}) {
  const titleId = useId()
  const dialogRef = useRef<HTMLElement>(null)
  const [files, setFiles] = useState<File[]>([])
  const [note, setNote] = useState('')
  const [localError, setLocalError] = useState<string | null>(null)

  useEffect(() => {
    dialogRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onCancel()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [busy, onCancel])

  const submit = () => {
    if (!files.length) {
      setLocalError('请先上传至少一张供应商确认收到信息的聊天截图。')
      return
    }
    setLocalError(null)
    void onConfirm(files, note.trim())
  }

  return createPortal(
    <div
      className="ui-overlay fixed inset-0 z-[105] grid place-items-center p-3 sm:p-5"
      onClick={(event) => {
        event.stopPropagation()
        if (event.target === event.currentTarget && !busy) onCancel()
      }}
    >
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="flex max-h-[90dvh] w-full max-w-xl flex-col overflow-hidden rounded-panel border border-border bg-surface shadow-panel outline-none"
      >
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-5 py-4">
          <h2 id={titleId} className="text-base font-semibold text-ink">{title}</h2>
          <UiButton aria-label="关闭确认弹窗" disabled={busy} onClick={onCancel}>
            <X size={16} />
          </UiButton>
        </header>
        <div className="min-h-0 space-y-4 overflow-y-auto p-5 text-sm leading-6">
          <p className="text-text">{message}</p>
          {requestReason?.trim() && (
            <div className="rounded-control border border-border bg-surface-muted/50 px-3 py-2 text-xs leading-5">
              <span className="font-medium text-muted">业务发起原因/说明：</span>
              <span className="whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">{requestReason.trim()}</span>
            </div>
          )}
          <ProductionSupplierConfirmUpload
            files={files}
            disabled={busy}
            onChange={(next) => {
              setFiles(next)
              if (next.length) setLocalError(null)
            }}
          />
          <label className="block space-y-1.5 text-sm">
            <span className="font-medium text-ink">跟单备注（选填）</span>
            <textarea
              aria-label="跟单确认备注"
              maxLength={4000}
              disabled={busy}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="可补充与供应商沟通的关键信息。"
              className="block min-h-20 w-full resize-y rounded-control border border-border bg-surface p-3 leading-6 outline-none transition placeholder:text-muted focus:border-brand focus:ring-2 focus:ring-brand/15"
            />
          </label>
          {(localError || error) && (
            <p role="alert" className="rounded-control border border-danger bg-danger-surface p-3 text-sm text-danger">
              {localError || error}
            </p>
          )}
        </div>
        <footer className="flex shrink-0 justify-end gap-2 border-t border-border px-5 py-3.5">
          <UiButton disabled={busy} onClick={onCancel}>取消</UiButton>
          <UiButton variant={variant} disabled={busy || !files.length} onClick={submit}>
            {busy ? '正在提交…' : confirmLabel}
          </UiButton>
        </footer>
      </section>
    </div>,
    document.body,
  )
}
