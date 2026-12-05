import { ProductionWorkflowMediaCell } from './ProductionWorkflowMediaCell'
import { productionListActionSummary } from './productionListAction'
import type { ProductionDetail } from './productionWorkspaceTypes'

export function ProductionMoldConfirmation({ detail }: { detail: ProductionDetail }) {
  return <section aria-label="版种影像确认" className="space-y-3 rounded-control border border-border p-4">
    <h3 className="text-sm font-semibold text-ink">版种影像确认</h3>
    {detail.moldImages?.some((file) => file.url)
      ? <div className="h-44"><ProductionWorkflowMediaCell files={detail.moldImages} label="版种影像" /></div>
      : <p className="text-sm text-muted">暂无版种影像，请核对生产单资料。</p>}
    <p className="text-sm leading-6 text-muted">{productionListActionSummary({ action: 'confirm_mold' }, detail)}</p>
  </section>
}
