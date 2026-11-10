import { ProductionWorkflowMediaCell } from './ProductionWorkflowMediaCell'
import { productionListActionSummary } from './productionListAction'
import type { ProductionDetail } from './productionWorkspaceTypes'

export function ProductionMoldConfirmation({ detail }: { detail: ProductionDetail }) {
  return <section aria-label="模具影像确认" className="space-y-3 rounded-control border border-border p-4">
    <h3 className="text-sm font-semibold text-ink">模具影像确认</h3>
    {detail.moldImages?.some((file) => file.url)
      ? <div className="h-44"><ProductionWorkflowMediaCell files={detail.moldImages} label="模具影像" /></div>
      : <p className="text-sm text-muted">暂无模具影像，请核对生产单资料。</p>}
    <p className="text-sm leading-6 text-muted">{productionListActionSummary({ action: 'confirm_mold' })}</p>
  </section>
}
