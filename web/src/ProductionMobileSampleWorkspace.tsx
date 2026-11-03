import type { ComponentProps } from 'react'
import type { ProductionWorkflowWorkspace } from './ProductionWorkflowWorkspace'
import { StatusBadge } from './StatusBadge'
import { productionStatusDisplayLabel } from '../../shared/production-order-workflow'
import { productionSyncStatusLabel, productionSyncStatusTone } from './productionSyncStatusLabel'

export function ProductionMobileSampleWorkspace({ detail, content, actions, error, details }: ComponentProps<typeof ProductionWorkflowWorkspace>) {
  return (
    <main aria-label="生产流程工作区" className="flex min-w-0 flex-none flex-col bg-surface">
      <header className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
        <div className="flex min-w-0 items-start gap-3">
          {detail.image && <img src={detail.image} alt="产品图" className="size-16 shrink-0 rounded-control border border-border object-contain" />}
          <div className="min-w-0">
          <h1 className="break-all text-base font-semibold text-ink">{detail.sku || '生产单'}</h1>
          <p className="mt-1 break-all font-mono text-xs text-muted">{detail.businessId || detail.id}</p>
          <div className="mt-1.5"><StatusBadge status={detail.outcome ?? detail.status}>{productionStatusDisplayLabel(detail.outcome ?? detail.status, detail.orderType, detail.laborStatus)}</StatusBadge></div>
          </div>
        </div>
      </header>
      <section aria-labelledby="production-current-step" className="px-4 pt-4 pb-3">
        <h2 id="production-current-step" className="mb-4 text-base font-semibold text-ink">当前步骤</h2>
        {error && <p role="alert" className="mb-3 border-l-2 border-danger bg-danger-surface px-3 py-2 text-sm text-danger">{error}</p>}
        {content}
      </section>
      <details className="mx-4 rounded-control border border-border">
        <summary className="min-h-11 cursor-pointer px-3 py-3 text-sm font-medium text-text">查看生产资料</summary>
        <div className="px-3 pb-3">
        {details}
        </div>
      </details>
      {actions && <footer aria-label="当前步骤操作" className="sticky bottom-0 z-10 flex flex-wrap justify-end gap-2 border-t border-border bg-surface px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))] [&_button]:min-h-11 [&_button]:flex-1">{actions}</footer>}
      {detail.syncStatus !== 'local_only' && <p role="status" className={`px-4 py-2 text-xs ${productionSyncStatusTone(detail.syncStatus)}`}>{productionSyncStatusLabel(detail.syncStatus)}</p>}
    </main>
  )
}
