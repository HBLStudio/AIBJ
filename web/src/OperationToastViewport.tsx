import { CheckCircle2, CircleAlert, Info, LoaderCircle, RefreshCw, X } from 'lucide-react'
import { CopyRequestErrorButton } from './CopyRequestErrorButton'
import { OPEN_INBOX_EVENT } from './operationCopy'
import type { OperationToast } from './operationToasts'
import { errorRequestId } from './requestTrace'

export function OperationToastViewport({ toasts, onDismiss }: { toasts: OperationToast[]; onDismiss: (id: string) => void }) {
  return <div data-operation-toast aria-live="polite" aria-atomic="true" className="pointer-events-none fixed bottom-4 right-4 z-[200] flex max-h-[calc(100dvh-32px)] w-[min(400px,calc(100vw-32px))] flex-col items-end gap-3 overflow-y-auto">
    {toasts.map((toast) => {
      const Icon = toast.tone === 'success' ? CheckCircle2 : toast.tone === 'failure' ? CircleAlert : toast.tone === 'loading' ? LoaderCircle : Info
      const opensInbox = (toast.tone === 'failure' || toast.tone === 'loading') && !toast.action
      const requestId = errorRequestId(toast.detail ?? '')
      const detail = requestId ? toast.detail?.replace(/\s*请求 ID：\S+\s*$/i, '').trim() : toast.detail
      const openInbox = () => { window.dispatchEvent(new Event(OPEN_INBOX_EVENT)); onDismiss(toast.id) }
      return <section
        key={toast.id}
        role={toast.tone === 'failure' ? 'alert' : 'status'}
        className={`ui-dialog pointer-events-auto w-full shrink-0 rounded-xl border border-border bg-surface p-4 text-ink shadow-popover ${opensInbox ? 'cursor-pointer' : ''}`}
        onClick={opensInbox ? openInbox : undefined}
      >
        <div className="flex items-center gap-3">
          <span className={`flex size-8 shrink-0 items-center justify-center rounded-full ${toast.tone === 'success' ? 'bg-brand-surface text-brand' : toast.tone === 'failure' ? 'bg-danger-surface text-danger' : toast.tone === 'info' ? 'bg-brand-surface text-brand' : 'bg-surface-muted text-muted'}`}>
            <Icon size={18} className={toast.tone === 'loading' ? 'animate-spin motion-reduce:animate-none' : ''} aria-hidden="true" />
          </span>
          <strong className="min-w-0 flex-1 break-words text-sm font-semibold leading-5 text-ink-strong">{toast.title}</strong>
          <button type="button" aria-label="关闭提示" title="关闭提示" onClick={(event) => { event.stopPropagation(); onDismiss(toast.id) }} className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted hover:bg-surface-muted hover:text-ink">
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        {detail && <p data-toast-detail className="mt-2 break-words text-[13px] leading-[21px] text-text [overflow-wrap:anywhere]">{detail}</p>}
        {requestId && <div data-toast-request-id className="mt-3 flex flex-wrap items-baseline gap-x-2 gap-y-1 rounded-md bg-surface-muted px-2 py-1.5">
          <span className="shrink-0 text-[11px] leading-4 text-muted">请求编号</span>
          <code className="select-text text-[11px] leading-4 text-text [overflow-wrap:anywhere]">{requestId}</code>
        </div>}
        {(toast.action || toast.tone === 'failure' || opensInbox) && <div className="mt-3 flex flex-wrap items-center gap-2" onClick={event => event.stopPropagation()}>
          {toast.action && <button type="button" onClick={() => toast.action?.onClick()} className="inline-flex min-h-8 items-center justify-center gap-1.5 rounded-md bg-brand px-3 text-xs font-medium text-white hover:bg-brand-hover">
            <RefreshCw size={14} aria-hidden="true" />{toast.action.label}
          </button>}
          {toast.tone === 'failure' && <CopyRequestErrorButton variant="button" text={`${toast.title}：${toast.detail ?? ''}`} />}
          {opensInbox && <button type="button" onClick={openInbox} className="min-h-8 rounded-md px-2 text-xs text-muted hover:bg-surface-muted hover:text-ink">查看详情</button>}
        </div>}
      </section>
    })}
  </div>
}
