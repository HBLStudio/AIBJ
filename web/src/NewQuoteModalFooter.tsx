import { Send } from 'lucide-react'
import { UiButton } from './UiButton'

export function NewQuoteModalFooter({
  busy,
  submitting,
  hasProducts,
  submitBlockedReason = '',
  onClose,
  onSubmit,
}: {
  busy: boolean
  submitting: boolean
  hasProducts: boolean
  submitBlockedReason?: string
  onClose: () => void
  onSubmit: () => void
}) {
  return (
    <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-border-subtle bg-surface-muted px-6 py-4">
      {submitBlockedReason ? <p className="mr-auto text-xs text-[#8a5b13]">{submitBlockedReason}</p> : null}
      <UiButton
        type="button"
        onClick={onClose}
        disabled={busy}
      >
        取消
      </UiButton>
      <UiButton
        variant="primary"
        type="button"
        onClick={onSubmit}
        title={submitBlockedReason || undefined}
        disabled={!hasProducts || busy || Boolean(submitBlockedReason)}
      >
        {submitting ? <span className="size-4 animate-spin rounded-full border-2 border-white/35 border-t-white" /> : <Send size={16} />}
        {submitting ? '提交中...' : '提交报价'}
      </UiButton>
    </footer>
  )
}
