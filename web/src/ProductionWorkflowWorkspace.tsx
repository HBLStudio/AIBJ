import type { ReactNode } from 'react'
import type { ProductionDetail } from './productionWorkspaceTypes'
import { ProductionWorkflowSummary } from './ProductionWorkflowSummary'
import { StatusBadge } from './StatusBadge'
import { productionStatusDisplayLabel } from '../../shared/production-order-workflow'
import { productionSyncStatusLabel, productionSyncStatusTone } from './productionSyncStatusLabel'

export function ProductionWorkflowWorkspace({
  detail,
  content,
  actions,
  error,
  details,
  onActionHostReady,
}: {
  detail: ProductionDetail
  content?: ReactNode
  actions?: ReactNode
  error?: string | null
  details?: ReactNode
  onActionHostReady?: (element: HTMLDivElement | null) => void
}) {
  const isTerminal = detail.complete || detail.voided
  const hasActions = Boolean(actions)
  return (
    <section aria-label="生产流程工作区" className="flex min-w-0 flex-none flex-col overflow-x-clip rounded-panel border border-border bg-surface shadow-panel xl:min-h-0 xl:flex-1 xl:overflow-x-hidden xl:overflow-y-auto">
      <section className="flex flex-none flex-col px-5 pb-5">
        {(!isTerminal || (detail.canEditAcrossWorkflow && hasActions)) && <header className="sticky top-0 z-20 -mx-5 border-b border-border bg-surface px-5 py-3">
          <div className="flex min-h-10 flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h2 id="production-current-step" className="text-sm font-semibold text-ink">当前步骤</h2>
              <StatusBadge status={detail.outcome ?? detail.status}>{productionStatusDisplayLabel(detail.outcome ?? detail.status, detail.orderType, detail.laborStatus)}</StatusBadge>
              {detail.urgency === '紧急' && <span className="relative inline-flex h-5 items-center overflow-hidden rounded bg-danger-surface px-1.5 text-[11px] font-semibold leading-4 text-danger">【加急】</span>}
            </div>
            {hasActions && <div ref={onActionHostReady} aria-label="当前步骤操作" className="production-sticky-actions flex flex-wrap items-center justify-end gap-2">{actions}</div>}
          </div>
          {error && <div role="alert" tabIndex={-1} className="mt-2 rounded-control border border-danger bg-danger-surface px-3 py-2 text-sm text-danger">{error}</div>}
        </header>}
        <div className="flex flex-col py-5">
          {detail.relatedQuoteAmbiguous && <p role="alert" className="mb-4 rounded-control border border-danger bg-danger-surface px-3 py-2 text-sm text-danger">关联工费记录不唯一，已停止自动选择当前记录；请先处理重复关联。</p>}
          {content ?? (!isTerminal ? <ProductionWorkflowSummary detail={detail} /> : null)}
          {details}
        </div>
        {detail.syncStatus !== 'local_only' && <p role="status" className={`mx-auto mt-3 w-full max-w-5xl text-xs ${productionSyncStatusTone(detail.syncStatus)}`}>{productionSyncStatusLabel(detail.syncStatus)}</p>}
      </section>
      {isTerminal && error && !(detail.canEditAcrossWorkflow && hasActions) && <div role="alert" tabIndex={-1} className="mx-5 mt-0 shrink-0 rounded-control border border-danger bg-danger-surface px-3 py-2 text-sm text-danger">{error}</div>}
    </section>
  )
}
