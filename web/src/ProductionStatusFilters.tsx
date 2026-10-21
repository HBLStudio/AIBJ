import { CheckCircle2, ClipboardList, RotateCcw } from 'lucide-react'
import type { ProductionView } from '../../shared/production-order-workflow'
import type { ProductionListResponse } from './productionWorkspaceTypes'

const overviewViews = [
  ['all', '全部', ClipboardList],
  ['done', '已完成', CheckCircle2],
  ['void', '作废', RotateCcw],
] as const

const workflowViews = [
  ['assign', '业务指派跟单'],
  ['cad_submit', '跟单提交CAD'],
  ['cad', '业务确认CAD'],
  ['supplier', '跟单确认供应商'],
  ['sample', '业务确认产品'],
  ['follow', '工费审核/合同下单'],
  ['product_return', '跟单寄回产品'],
  ['product_media', '跟单提交产品影像'],
  ['remake', '跟单重做判断'],
] as const

const focusClass = 'transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2'

export function ProductionStatusFilters({ summary, view, onChange }: {
  summary: ProductionListResponse['summary']
  view: ProductionView
  onChange: (view: ProductionView) => void
}) {
  return <section aria-label="生产状态筛选" className="shrink-0 rounded-card border border-border bg-surface">
    <div className="flex flex-wrap items-center gap-1 border-b border-border px-3 py-2">
      {overviewViews.map(([value, label, Icon]) => <button
        key={value}
        type="button"
        aria-pressed={view === value}
        onClick={() => onChange(value)}
        className={`inline-flex h-9 items-center gap-2 rounded-control px-3 text-sm ${focusClass} ${view === value ? 'bg-brand-surface font-medium text-brand' : 'text-muted hover:bg-surface-muted hover:text-ink-strong'}`}
      >
        <Icon size={15} aria-hidden="true" />
        <span>{label}</span>
        <strong className="ml-1 text-base font-semibold tabular-nums">{summary[value] ?? 0}</strong>
      </button>)}
    </div>
    <div className="flex items-start gap-3 px-4 py-3">
      <span className="shrink-0 py-2 text-xs text-muted">流程待办</span>
      <div className="flex min-w-0 flex-wrap gap-2">
        {workflowViews.map(([value, label]) => {
          const count = summary[value] ?? 0
          const selected = view === value
          const attention = value === 'remake' && count > 0
          return <button
            key={value}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(value)}
            className={`inline-flex h-8 items-center gap-2 whitespace-nowrap rounded-control border px-2.5 text-[13px] ${focusClass} ${selected ? 'border-brand bg-brand-surface font-medium text-brand' : 'border-transparent bg-surface-muted text-text hover:border-border-strong hover:bg-brand-surface'}`}
          >
            <span>{label}</span>
            <strong className={`inline-flex min-w-5 items-center justify-center rounded px-1 text-xs font-semibold tabular-nums ${attention ? 'bg-danger-surface text-danger' : count > 0 ? 'bg-brand-surface text-brand' : 'text-subtle'}`}>{count}</strong>
          </button>
        })}
      </div>
    </div>
  </section>
}
