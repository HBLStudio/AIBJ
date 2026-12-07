import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, X } from 'lucide-react'
import { uiButtonClass } from './UiButton'

function stopPortalBubble(event: { stopPropagation: () => void }) {
  event.stopPropagation()
}

export function ConfirmDialog({
  title = '请确认操作',
  message,
  details,
  confirmLabel = '确定',
  cancelLabel = '取消',
  busy = false,
  reasonRequired = false,
  reasonLabel = '原因',
  error,
  variant = 'primary',
  onConfirm,
  onCancel,
  extraAction,
  detailsLabel = '离开后以下内容不会保存',
  detailsAriaLabel = '未保存内容',
  children,
  secondaryAction,
  confirmDisabled: confirmDisabledProp = false,
}: {
  title?: string
  message: string
  details?: string[]
  cancelLabel?: string
  confirmLabel?: string
  busy?: boolean
  reasonRequired?: boolean
  reasonLabel?: string
  error?: string | null
  variant?: 'primary' | 'warning' | 'danger'
  onConfirm: (reason?: string) => void
  onCancel: () => void
  extraAction?: { label: string; onClick: () => void }
  detailsLabel?: string
  detailsAriaLabel?: string
  children?: ReactNode
  secondaryAction?: { label: string; onClick: () => void }
  confirmDisabled?: boolean
}) {
  const titleId = useId()
  const cancelRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLElement>(null)
  const restoreFocusRef = useRef<HTMLElement | null>(null)
  const busyRef = useRef(busy)
  const onCancelRef = useRef(onCancel)
  busyRef.current = busy
  onCancelRef.current = onCancel
  const [reason, setReason] = useState('')
  useEffect(() => {
    // StrictMode runs this effect twice. Once focus is inside the child dialog,
    // keep the original trigger instead of replacing it with the Cancel button.
    if (!restoreFocusRef.current || !dialogRef.current?.contains(document.activeElement)) {
      restoreFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    }
    cancelRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing && !busyRef.current) onCancelRef.current()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      const target = restoreFocusRef.current
      window.requestAnimationFrame(() => {
        // Ignore the first StrictMode cleanup; the dialog is still mounted.
        if (dialogRef.current?.isConnected) return
        if (target?.isConnected) target.focus()
      })
    }
  }, [])
  const confirmDisabled = busy || confirmDisabledProp || (reasonRequired && !reason.trim())
  const confirmClass = uiButtonClass(variant)
  const dismiss = (event: MouseEvent) => {
    event.stopPropagation()
    if (!busy) onCancel()
  }
  const accept = (event: MouseEvent) => {
    event.stopPropagation()
    onConfirm(reasonRequired ? reason.trim() : undefined)
  }
  const trapFocus = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Tab') return
    const focusable = [...(dialogRef.current?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
    ) ?? [])].filter((element) => element.getClientRects().length > 0)
    if (!focusable.length) return
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }
  return createPortal(
    <div
      className="ui-overlay fixed inset-0 z-[120] grid place-items-center p-4"
      role="presentation"
      onMouseDown={stopPortalBubble}
      onClick={(event) => { event.stopPropagation(); if (event.target === event.currentTarget && !busy) onCancel() }}
    >
      <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} className="ui-dialog w-full max-w-md overflow-hidden rounded-panel border border-border bg-surface shadow-panel" onKeyDown={trapFocus} onMouseDown={stopPortalBubble} onClick={stopPortalBubble}>
        <header className="flex items-center justify-between border-b border-border px-5 py-4">
          <h2 id={titleId} className="flex items-center gap-2 text-base font-semibold text-ink"><AlertTriangle size={18} className="text-warning" />{title}</h2>
          <button type="button" aria-label="关闭确认弹窗" title="关闭" disabled={busy} onClick={dismiss} className="grid size-8 place-items-center rounded-md text-muted hover:bg-surface-muted disabled:opacity-50"><X size={17} /></button>
        </header>
        <div className="space-y-4 px-5 py-5 text-sm leading-6 text-text">
          <p>{message}</p>
          {children}
          {details && details.length > 0 && <div className="rounded-lg border border-warning-border bg-warning-surface p-3.5" aria-label={detailsAriaLabel}>
            <div className="mb-2 flex items-center justify-between gap-3">
              <span className="text-xs font-semibold text-warning">{detailsLabel}</span>
              <span className="rounded-full bg-white/80 px-2 py-0.5 text-[11px] font-semibold text-warning">{details.length} 项</span>
            </div>
            <ul className="grid max-h-[45dvh] gap-1.5 overflow-y-auto sm:grid-cols-2">
              {details.map((item) => <li key={item} className="flex min-w-0 items-start gap-2 rounded-md bg-white/75 px-2.5 py-1.5 text-xs leading-5 text-text"><span className="mt-2 size-1.5 shrink-0 rounded-full bg-warning" aria-hidden="true" /><span className="break-words">{item}</span></li>)}
            </ul>
          </div>}
          {error && <p role="alert" className="rounded-md border border-danger bg-danger-surface px-3 py-2 text-sm text-danger">{error}</p>}
          {reasonRequired && <label className="block"><span className="mb-1.5 block text-sm font-medium text-text">{reasonLabel}</span><textarea aria-label={reasonLabel} value={reason} onChange={(event) => setReason(event.target.value)} rows={4} className="w-full resize-y rounded-control border border-border bg-surface px-3 py-2 text-sm text-ink outline-none transition-colors focus:border-brand focus:ring-2 focus:ring-brand-surface-hover" /></label>}
        </div>
        <footer className="flex flex-wrap justify-end gap-2 border-t border-border bg-surface-muted px-5 py-3">
          <button ref={cancelRef} type="button" disabled={busy} onClick={dismiss} className={uiButtonClass('secondary')}>{cancelLabel}</button>
          {secondaryAction && <button type="button" disabled={busy} onClick={(event) => { event.stopPropagation(); secondaryAction.onClick() }} className={uiButtonClass('secondary')}>{secondaryAction.label}</button>}
          {extraAction && <button type="button" disabled={busy} onClick={(event) => { event.stopPropagation(); extraAction.onClick() }} className={uiButtonClass('danger')}>{extraAction.label}</button>}
          <button type="button" disabled={confirmDisabled} onClick={accept} className={confirmClass}>{busy ? '处理中...' : confirmLabel}</button>
        </footer>
      </section>
    </div>,
    document.body,
  )
}
