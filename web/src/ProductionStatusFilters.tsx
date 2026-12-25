import { ClipboardList, FileCheck2, PackageCheck, RotateCcw, Undo2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { WorkspaceStatusBar, type WorkspaceStatusTab } from './WorkspaceStatusBar'
import type { ProductionCategory } from '../../shared/production-workspace-views'
import type { ProductionView } from '../../shared/production-order-workflow'
import type { ProductionListResponse } from './productionWorkspaceTypes'
import { productionWorkflowOwnership } from './productionColumnOwnership'
import type { WorkspaceTestScope } from './useWorkspaceTestScope'

const overviewViews = [
  ['all', '全部', ClipboardList],
  ['inbound', '已入库发货', PackageCheck],
  ['closed', '结单', FileCheck2],
  ['returned', '已退货', Undo2, 'danger'],
  ['void', '已作废', RotateCcw, 'danger'],
] as const

type WorkflowView = Pick<WorkspaceStatusTab, 'value' | 'label' | 'tone' | 'groupStart'>

const businessWorkflowViews: WorkflowView[] = [
  { value: 'assign', label: '业务指派跟单' },
  { value: 'cad', label: '业务确认CAD图' },
  { value: 'sample', label: '业务确认产品' },
  { value: 'mold_confirm', label: '业务确认版种影像' },
  { value: 'cad_submit', label: '跟单提交CAD图', groupStart: true },
  { value: 'supplier', label: '跟单确认供应商' },
  { value: 'mold_media', label: '跟单提交版种影像' },
  { value: 'product_media', label: '跟单提交产品影像' },
  { value: 'remake', label: '跟单确认是否重做', tone: 'warning' },
  { value: 'pause_pending', label: '跟单确认暂停', tone: 'warning' },
  { value: 'paused', label: '已暂停生产', tone: 'warning' },
  { value: 'resume_pending', label: '跟单确认启用', tone: 'warning' },
  { value: 'void_pending', label: '跟单确认是否作废', tone: 'warning' },
  { value: 'follow', label: '核费与下发中', groupStart: true },
  { value: 'close_pending', label: '结单待审核', groupStart: true },
]

const followerWorkflowViews: WorkflowView[] = [
  { value: 'cad_submit', label: '跟单提交CAD图' },
  { value: 'supplier', label: '跟单确认供应商' },
  { value: 'mold_media', label: '跟单提交版种影像' },
  { value: 'product_media', label: '跟单提交产品影像' },
  { value: 'remake', label: '跟单确认是否重做', tone: 'warning' },
  { value: 'pause_pending', label: '跟单确认暂停', tone: 'warning' },
  { value: 'paused', label: '已暂停生产', tone: 'warning' },
  { value: 'resume_pending', label: '跟单确认启用', tone: 'warning' },
  { value: 'void_pending', label: '跟单确认是否作废', tone: 'warning' },
  { value: 'cad', label: '业务确认CAD图', groupStart: true },
  { value: 'sample', label: '业务确认产品' },
  { value: 'mold_confirm', label: '业务确认版种影像' },
  { value: 'follow', label: '核费与下发中', groupStart: true },
  { value: 'close_pending', label: '结单待审核', groupStart: true },
]

const categoryViews = [
  ['bulk', '大货'],
  ['sample_order', '样品'],
  ['bead', '串珠款'],
  ['manual', '手动新建'],
  ['system', '关联生成'],
] as const satisfies ReadonlyArray<readonly [ProductionCategory, string]>

export function ProductionStatusFilters({ summary, categories, view, category, roleCodes, onChange, onCategoryChange, action, personalSlot, personalSelectedId, onPersonalSelected, onRequestChange, countsUnavailable, testScope }: {
  summary: ProductionListResponse['summary']
  categories: ProductionListResponse['categories']
  view: ProductionView
  category: ProductionCategory | ''
  roleCodes: string[]
  onChange: (view: ProductionView) => void
  onCategoryChange: (category: ProductionCategory | '') => void
  action?: ReactNode
  personalSlot?: ReactNode
  personalSelectedId?: string | null
  onRequestChange?: (run: () => void) => void
  onPersonalSelected?: (id: string | null) => void
  countsUnavailable?: boolean
  testScope?: WorkspaceTestScope
}) {
  const followerFirst = roleCodes.includes('order_follower') && !roleCodes.includes('sales')
  const workflowViews = followerFirst ? followerWorkflowViews : businessWorkflowViews
  return <WorkspaceStatusBar
    testScope={testScope}
    className="production-status-filters"
    compactSecondary
    countsUnavailable={countsUnavailable}
    label="生产状态筛选"
    action={action}
    personalSlot={personalSlot}
    selected={personalSelectedId ? 'personal:' + personalSelectedId : category ? 'category:' + category : view}
    onChange={(value) => {
      const apply = () => {
      onPersonalSelected?.(null)
      if (value.startsWith('category:')) {
        onCategoryChange(value.slice('category:'.length) as ProductionCategory)
        onChange('all')
      } else {
        onCategoryChange('')
        onChange(value as ProductionView)
      }
      }
      if (onRequestChange) onRequestChange(apply); else apply()
    }}
    secondaryLabel="流程状态"
    primary={[
      ...overviewViews.map(([value, label, icon, tone]) => ({ value, label, count: summary[value] ?? 0, icon, tone })),
      ...categoryViews.map(([value, label]) => ({ value: `category:${value}`, label, count: categories?.[value] ?? 0 })),
    ]}
    secondary={workflowViews.map((item) => ({ ...item, className: 'production-workflow-' + productionWorkflowOwnership(item.value), count: summary[item.value as keyof typeof summary] ?? 0 }))}
  />
}
