import { useRef } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { uiButtonClass } from './UiButton'
import { useNewQuoteDialogFocus } from './useNewQuoteDialogFocus'
import { ProductionBulkMoldChoice } from './ProductionBulkMoldChoice'
import { ProductionProductImagesChoice } from './ProductionProductImagesChoice'

export function ProductionBulkQuantityDialog({
  value,
  busy,
  error,
  onChange,
  needsMold,
  onNeedsMoldChange,
  needsProductImages,
  onNeedsProductImagesChange,
  onCancel,
  onConfirm,
}: {
  value: string
  busy: boolean
  error?: string | null
  onChange: (value: string) => void
  needsMold: boolean | null
  onNeedsMoldChange: (value: boolean) => void
  needsProductImages: boolean | null
  onNeedsProductImagesChange: (value: boolean) => void
  onCancel: () => void
  onConfirm: () => void
}) {
  const dialogRef = useRef<HTMLElement>(null)
  const valid = Number.isSafeInteger(Number(value)) && Number(value) > 0 && typeof needsMold === 'boolean' && typeof needsProductImages === 'boolean'
  useNewQuoteDialogFocus(dialogRef, busy, onCancel)

  return createPortal(
    <div className="ui-overlay fixed inset-0 z-[120] grid place-items-center p-4" role="presentation" onMouseDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); if (event.target === event.currentTarget && !busy) onCancel() }}>
      <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="bulk-quantity-title" tabIndex={-1} className="ui-dialog flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-panel border border-border bg-surface shadow-panel" onMouseDown={(event) => event.stopPropagation()} onKeyDownCapture={(event) => {
        const composingButton = event.target instanceof HTMLButtonElement && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)
        if (event.key === 'Enter' && (busy || composingButton || event.repeat)) event.preventDefault()
      }}>
        <header className="flex shrink-0 items-center justify-between border-b border-border px-5 py-4">
          <h2 id="bulk-quantity-title" className="text-base font-semibold text-ink">确认做大货</h2>
          <button type="button" aria-label="关闭数量弹窗" disabled={busy} onClick={onCancel} className="grid size-8 place-items-center rounded-md text-muted hover:bg-surface-muted disabled:opacity-50"><X size={17} /></button>
        </header>
        <div className="min-h-0 space-y-4 overflow-y-auto px-5 py-5">
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-text">转大货数量 <span className="text-danger">*</span></span>
            <input data-dialog-initial-focus aria-label="转大货数量" type="number" min="1" step="1" inputMode="numeric" value={value} disabled={busy} onChange={(event) => onChange(event.target.value)} onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
              event.preventDefault()
              if (valid && !busy) onConfirm()
            }} className="h-10 w-full rounded-control border border-border bg-surface px-3 text-sm text-ink outline-none focus:border-focus disabled:opacity-50" />
          </label>
          <ProductionBulkMoldChoice value={needsMold} busy={busy} onChange={onNeedsMoldChange} />
          <ProductionProductImagesChoice value={needsProductImages} busy={busy} onChange={onNeedsProductImagesChange} />
          {error && <p role="alert" className="rounded-md border border-danger bg-danger-surface px-3 py-2 text-sm text-danger">{error}</p>}
        </div>
        <footer className="flex shrink-0 justify-end gap-2 border-t border-border bg-surface-muted px-5 py-3">
          <button type="button" disabled={busy} onClick={onCancel} className={uiButtonClass('secondary')}>取消</button>
          <button type="button" disabled={busy || !valid} onClick={onConfirm} className={uiButtonClass('primary')}>{busy ? '处理中...' : '确认做大货'}</button>
        </footer>
      </section>
    </div>,
    document.body,
  )
}
