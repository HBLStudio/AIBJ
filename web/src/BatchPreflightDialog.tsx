import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, CheckCircle2, ExternalLink, X } from 'lucide-react'
import type { BatchPreflightResult } from './batchPreflight'
import { UiButton } from './UiButton'

export type BatchPreflightDialogProps = {
  title: string
  actionLabel?: string
  result: BatchPreflightResult
  busy?: boolean
  onProceedEligible: (eligibleIds: string[], unselectIneligible: boolean) => void
  onCancel: () => void
}

export function BatchPreflightDialog({
  title,
  actionLabel,
  result,
  busy = false,
  onProceedEligible,
  onCancel,
}: BatchPreflightDialogProps) {
  const titleId = useId()
  const dialogRef = useRef<HTMLElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const [unselectIneligible, setUnselectIneligible] = useState(true)
  const [showEligibleList, setShowEligibleList] = useState(false)
  const busyRef = useRef(busy)
  const onCancelRef = useRef(onCancel)
  busyRef.current = busy
  onCancelRef.current = onCancel

  useEffect(() => {
    cancelRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing && !busyRef.current) {
        onCancelRef.current()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  const trapFocus = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Tab') return
    const focusable = [...(dialogRef.current?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
    ) ?? [])].filter((el) => el.getClientRects().length > 0)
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

  const eligibleCount = result.eligible.length
  const ineligibleCount = result.ineligible.length
  const hasEligible = eligibleCount > 0
  const primaryLabel = hasEligible
    ? `跳过异常项，仅${actionLabel ? `${actionLabel}` : '办理'}合格的 ${eligibleCount} 条`
    : '暂无可办理单据'

  const content = (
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
        onKeyDown={trapFocus}
        onClick={(event) => event.stopPropagation()}
        className="flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-panel outline-none"
      >
        <header className="flex shrink-0 items-start justify-between gap-4 border-b border-border px-5 py-4">
          <div className="flex items-start gap-3">
            <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${hasEligible ? 'bg-warning-surface text-warning' : 'bg-danger-surface text-danger'}`}>
              <AlertTriangle size={20} aria-hidden="true" />
            </span>
            <div>
              <h2 id={titleId} className="text-base font-semibold text-ink">
                {title} · 批量预检结果
              </h2>
              <p className="mt-1 text-xs text-muted">
                共勾选 {result.total} 条：可立即办理 <strong className="text-emerald-700">{eligibleCount}</strong> 条，无法办理 <strong className="text-danger">{ineligibleCount}</strong> 条
              </p>
            </div>
          </div>
          <UiButton aria-label="关闭批量预检结果" disabled={busy} onClick={onCancel}>
            <X size={16} />
          </UiButton>
        </header>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-emerald-800">
              <CheckCircle2 size={16} aria-hidden="true" className="shrink-0" />
              <span>可立即办理</span>
              <strong className="ml-auto text-base">{eligibleCount} 条</strong>
            </div>
            <div className="flex items-center gap-2 rounded-lg border border-danger-border bg-danger-surface px-3.5 py-2.5 text-danger">
              <AlertTriangle size={16} aria-hidden="true" className="shrink-0" />
              <span>无法办理</span>
              <strong className="ml-auto text-base">{ineligibleCount} 条</strong>
            </div>
          </div>

          {ineligibleCount > 0 && (
            <div>
              <h3 className="mb-2 text-xs font-semibold text-text">
                无法办理明细（{ineligibleCount} 条）
              </h3>
              <div className="overflow-hidden rounded-lg border border-border">
                <ul className="divide-y divide-border bg-surface text-xs" aria-label="无法办理单据列表">
                  {result.ineligible.map((item) => (
                    <li key={item.id} className="flex flex-col gap-1 px-3.5 py-2.5 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {item.detailUrl ? (
                            <a
                              href={item.detailUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-mono font-medium text-brand hover:underline"
                            >
                              {item.businessNo}
                              <ExternalLink size={11} aria-hidden="true" />
                            </a>
                          ) : (
                            <span className="font-mono font-medium text-ink">{item.businessNo}</span>
                          )}
                          <span className="text-muted">SKU：{item.sku || '未填写'}</span>
                          {item.ownerName && (
                            <span className="rounded bg-surface-muted px-1.5 py-0.5 text-[11px] text-muted">
                              责任人：{item.ownerName}
                            </span>
                          )}
                        </div>
                        <p className="mt-1 leading-5 text-danger">{item.reason}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {hasEligible && (
            <div className="rounded-lg border border-border bg-surface-muted/40 px-3.5 py-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-text">可立即办理单据（{eligibleCount} 条）</span>
                <button
                  type="button"
                  className="text-brand hover:underline"
                  onClick={() => setShowEligibleList((value) => !value)}
                >
                  {showEligibleList ? '收起列表' : '查看列表'}
                </button>
              </div>
              {showEligibleList && (
                <ul className="mt-2 max-h-36 space-y-1 overflow-y-auto border-t border-border pt-2 text-muted" aria-label="可立即办理单据列表">
                  {result.eligible.map((item) => (
                    <li key={item.id} className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-ink">{item.businessNo}</span>
                      <span>SKU：{item.sku || '未填写'}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border bg-surface px-5 py-3.5">
          {hasEligible && ineligibleCount > 0 ? (
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-text">
              <input
                type="checkbox"
                checked={unselectIneligible}
                disabled={busy}
                onChange={(event) => setUnselectIneligible(event.target.checked)}
                className="size-3.5 rounded border-border accent-brand"
              />
              同时取消勾选无法办理的 {ineligibleCount} 条异常项
            </label>
          ) : (
            <span className="text-xs text-muted">
              {hasEligible ? '全部已选单据均符合办理条件。' : '请先处理上述异常单据后再重试。'}
            </span>
          )}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <button
              ref={cancelRef}
              type="button"
              disabled={busy}
              onClick={onCancel}
              className="rounded-control border border-border bg-surface px-3.5 py-1.5 text-sm font-medium text-text transition-colors hover:bg-surface-muted disabled:opacity-50"
            >
              取消
            </button>
            <UiButton
              variant="primary"
              disabled={!hasEligible || busy}
              onClick={() => onProceedEligible(result.eligible.map((item) => item.id), unselectIneligible)}
            >
              {primaryLabel}
            </UiButton>
          </div>
        </footer>
      </section>
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content
}
