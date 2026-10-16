import type { ComponentProps } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import type { ProductionWorkflowWorkspace } from './ProductionWorkflowWorkspace'
import { StatusBadge } from './StatusBadge'

export function ProductionMobileSampleWorkspace({ detail, content, actions, error, details, detailsVisible, onToggleDetails }: ComponentProps<typeof ProductionWorkflowWorkspace>) {
  return (
    <main aria-label="生产流程工作区" className="flex min-w-0 flex-none flex-col bg-surface">
      <header className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h1 className="break-all text-base font-semibold text-ink">{detail.sku || '生产单'}</h1>
          <div className="mt-1.5"><StatusBadge>{detail.status}</StatusBadge></div>
        </div>
        <button type="button" onClick={onToggleDetails} aria-expanded={detailsVisible} aria-controls="production-details" aria-label={detailsVisible ? '收起生产资料' : '显示生产资料'} title={detailsVisible ? '收起生产资料' : '显示生产资料'} className="grid size-11 shrink-0 place-items-center rounded-md border border-border text-brand">{detailsVisible ? <EyeOff size={20} aria-hidden="true" /> : <Eye size={20} aria-hidden="true" />}</button>
      </header>
      <div id="production-details" hidden={!detailsVisible} className="px-4 pt-4">
        {detailsVisible && details}
      </div>
      <section aria-labelledby="production-current-step" className="px-4 pt-4 pb-3">
        <h2 id="production-current-step" className="mb-4 text-base font-semibold text-ink">提交样品影像</h2>
        {error && <p role="alert" className="mb-3 border-l-2 border-danger bg-danger-surface px-3 py-2 text-sm text-danger">{error}</p>}
        {content}
      </section>
      {actions && <footer aria-label="当前步骤操作" className="sticky bottom-0 z-10 flex flex-wrap justify-end gap-2 border-t border-border bg-surface px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))] [&_button]:min-h-11 [&_button]:flex-1">{actions}</footer>}
      {detail.productionRequirements?.trim() && <details className="border-t border-border px-4 py-3 text-sm text-text"><summary className="cursor-pointer font-medium">生产要求</summary><p className="mt-2 whitespace-pre-wrap break-words leading-6">{detail.productionRequirements}</p></details>}
      {(detail.syncStatus === 'pending' || detail.syncStatus === 'failed') && <p role="status" className="px-4 py-2 text-xs text-muted">已保存在本地，等待同步</p>}
    </main>
  )
}
