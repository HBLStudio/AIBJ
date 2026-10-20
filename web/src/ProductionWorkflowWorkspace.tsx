import type { ReactNode } from 'react'
import { ChevronDown, ChevronUp, ExternalLink } from 'lucide-react'
import { UiButton } from './UiButton'
import type { ProductionDetail } from './productionWorkspaceTypes'
import type { ProductionCurrentTask } from '../../shared/production-current-task'
import { ProductionWorkflowSummary } from './ProductionWorkflowSummary'

export function ProductionWorkflowWorkspace({
  detail,
  task,
  content,
  actions,
  error,
  details,
  detailsVisible,
  onToggleDetails,
}: {
  detail: ProductionDetail
  task: ProductionCurrentTask
  content?: ReactNode
  actions?: ReactNode
  error?: string | null
  details?: ReactNode
  detailsVisible: boolean
  onToggleDetails: () => void
}) {
  const activeTask = task.primaryLabel ?? (detail.status === '待合同下单' ? '等待合同下单' : detail.status === '工费确认中' ? '等待确认工费' : '流程状态')
  return (
    <main aria-label="生产流程工作区" className="flex h-full min-w-0 flex-none flex-col overflow-x-hidden overflow-y-auto rounded-panel border border-border bg-surface shadow-panel xl:h-auto xl:min-h-0 xl:flex-1">
      <header className="flex shrink-0 justify-end border-b border-border bg-surface px-5 py-3">
        <UiButton onClick={onToggleDetails} icon={detailsVisible ? ChevronUp : ChevronDown} aria-expanded={detailsVisible} aria-controls="production-details" className="shrink-0">
          {detailsVisible ? '收起生产资料' : '显示生产资料'}
        </UiButton>
      </header>

      <div id="production-details" hidden={!detailsVisible} className="shrink-0 px-5 pt-5">
        {detailsVisible && details}
      </div>
      {error && <div role="alert" className="mx-5 mt-4 shrink-0 rounded-control border border-danger bg-danger-surface px-3 py-2 text-sm text-danger">{error}</div>}
      <section aria-labelledby="production-current-step" className="flex flex-none flex-col p-5">
        <div className="flex w-full flex-none flex-col overflow-visible rounded-panel border border-border bg-surface shadow-panel">
          <div className="sticky top-0 z-20 flex flex-wrap items-start justify-between gap-3 border-b border-border bg-surface px-5 py-4">
            <div className="min-w-0">
              <h2 id="production-current-step" className="text-sm font-semibold text-[#263b43]">{activeTask}</h2>
            </div>
          </div>
          <div className="flex flex-col px-5 py-5">
            {content ?? <ProductionWorkflowSummary detail={detail} />}
          </div>
          {actions && (
            <div aria-label="当前步骤操作" className="production-step-actions sticky bottom-0 z-20 flex flex-wrap items-center justify-end gap-2 border-t border-border bg-surface px-5 py-3 shadow-[0_-6px_16px_rgb(23_53_43_/_0.08)]">
              {actions}
            </div>
          )}
        </div>
        {detail.syncStatus === 'pending' || detail.syncStatus === 'failed' ? (
          <p className="mx-auto mt-3 flex w-full max-w-5xl items-center gap-1 text-xs text-[#8b6b22]">本地生产数据已保存，外部同步仍在处理中。<ExternalLink size={12} aria-hidden="true" /></p>
        ) : null}
      </section>
    </main>
  )
}
