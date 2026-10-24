import { CheckCircle2, ClipboardCheck, ClipboardList, RotateCcw } from 'lucide-react'
import { WorkspaceStatusBar } from './WorkspaceStatusBar'
import type { ProductionCategory } from '../../shared/production-workspace-views'
import type { ProductionView } from '../../shared/production-order-workflow'
import type { ProductionListResponse } from './productionWorkspaceTypes'

const overviewViews = [
  ['all', '全部', ClipboardList],
  ['todo', '待办', ClipboardCheck],
  ['done', '已完成', CheckCircle2],
  ['void', '作废', RotateCcw, 'danger'],
] as const

const workflowViews = [
  ['assign', '业务指派跟单'],
  ['cad_submit', '跟单提交CAD'],
  ['cad', '业务确认CAD'],
  ['supplier', '跟单确认供应商'],
  ['sample', '业务确认产品'],
  ['follow', '工费审核/合同下单'],
  ['product_media', '跟单提交产品影像'],
  ['mold_media', '业务提交模具影像'],
  ['remake', '跟单确认是否重做', 'warning'],
] as const

const categoryViews = [
  ['bulk', '大货'],
  ['sample_order', '样品'],
  ['manual', '人工创建'],
  ['system', '系统创建'],
] as const satisfies ReadonlyArray<readonly [ProductionCategory, string]>

export function ProductionStatusFilters({ summary, categories, view, category, onChange, onCategoryChange }: {
  summary: ProductionListResponse['summary']
  categories: ProductionListResponse['categories']
  view: ProductionView
  category: ProductionCategory | ''
  onChange: (view: ProductionView) => void
  onCategoryChange: (category: ProductionCategory | '') => void
}) {
  return <WorkspaceStatusBar
    label="生产状态筛选"
    selected={category ? `category:${category}` : view}
    onChange={(value) => {
      if (value.startsWith('category:')) {
        onCategoryChange(value.slice('category:'.length) as ProductionCategory)
        onChange('all')
      } else {
        onCategoryChange('')
        onChange(value as ProductionView)
      }
    }}
    secondaryLabel="流程状态"
    primary={[
      ...overviewViews.map(([value, label, icon, tone]) => ({ value, label, count: summary[value] ?? 0, icon, tone })),
      ...categoryViews.map(([value, label]) => ({ value: `category:${value}`, label, count: categories?.[value] ?? 0 })),
    ]}
    secondary={workflowViews.map(([value, label, tone]) => ({ value, label, count: summary[value] ?? 0, tone }))}
  />
}
