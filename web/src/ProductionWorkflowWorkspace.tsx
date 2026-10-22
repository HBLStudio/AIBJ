import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { ProductionDetail } from './productionWorkspaceTypes'
import { ProductionWorkflowSummary } from './ProductionWorkflowSummary'
import { ProductionProductInfoHeading } from './ProductionProductInfoHeading'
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
  const scrollRef = useRef<HTMLElement>(null)
  const [showProductTitle, setShowProductTitle] = useState(false)
  const isTerminal = detail.status === '已完成' || detail.status === '已作废'
  const hasActions = Boolean(actions)
  const updateTitle = () => {
    const scrollElement = scrollRef.current
    const productInfo = scrollElement?.querySelector<HTMLElement>('#production-product-info')
    setShowProductTitle(Boolean(scrollElement && productInfo && productInfo.offsetTop <= scrollElement.scrollTop + 72))
  }
  useEffect(() => { updateTitle() }, [details])
  return (
    <main ref={scrollRef} onScroll={updateTitle} aria-label="生产流程工作区" className="flex h-full min-w-0 flex-none flex-col overflow-x-hidden overflow-y-auto rounded-panel border border-border bg-surface shadow-panel xl:h-auto xl:min-h-0 xl:flex-1">
      <section className="flex flex-none flex-col px-5 pb-5">
        {!isTerminal && <header className="sticky top-0 z-20 -mx-5 flex min-h-16 flex-wrap items-center justify-between gap-3 border-b border-border bg-surface px-5 py-3">
          {showProductTitle ? <ProductionProductInfoHeading detail={detail} id="production-current-step" /> : <h2 id="production-current-step" className="text-sm font-semibold text-ink">当前步骤</h2>}
          {hasActions && <div ref={onActionHostReady} aria-label="当前步骤操作" className="production-sticky-actions flex flex-wrap items-center justify-end gap-2">{actions}</div>}
        </header>}
        <div className="flex flex-col py-5">
          {detail.relatedQuoteAmbiguous && <p role="alert" className="mb-4 rounded-control border border-danger bg-danger-surface px-3 py-2 text-sm text-danger">关联工费记录不唯一，已停止自动选择当前记录；请先处理重复关联。</p>}
          {content ?? (!isTerminal ? <ProductionWorkflowSummary detail={detail} /> : null)}
          {details}
        </div>
        {detail.syncStatus !== 'local_only' && <p role="status" className={`mx-auto mt-3 w-full max-w-5xl text-xs ${productionSyncStatusTone(detail.syncStatus)}`}>{productionSyncStatusLabel(detail.syncStatus)}</p>}
      </section>
      {error && <div role="alert" className="mx-5 mt-0 shrink-0 rounded-control border border-danger bg-danger-surface px-3 py-2 text-sm text-danger">{error}</div>}
    </main>
  )
}
