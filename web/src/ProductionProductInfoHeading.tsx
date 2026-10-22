import type { ProductionDetail } from './productionWorkspaceTypes'

export function ProductionProductInfoHeading({ detail, id }: {
  detail: Pick<ProductionDetail, 'orderType' | 'createMethodLabel'>
  id?: string
}) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <h2 id={id} className="text-sm font-semibold text-ink">产品信息</h2>
      <div role="group" aria-label="生产单信息标签" className="flex flex-wrap items-center gap-1.5">
        {detail.orderType?.trim() && <span aria-label="订单类型" className="rounded-control bg-brand-surface px-2 py-0.5 text-xs font-medium text-brand">{detail.orderType}</span>}
        {detail.createMethodLabel?.trim() && <span aria-label="创建方式" className="rounded-control bg-surface-muted px-2 py-0.5 text-xs text-muted">{detail.createMethodLabel}</span>}
      </div>
    </div>
  )
}
