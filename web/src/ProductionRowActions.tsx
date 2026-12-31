import { Send } from 'lucide-react'
import { workspaceStickyFill } from './workspaceStickyColumns'
import { productionRowActionLabel, productionRowActions, type ProductionRowTask } from './productionRowAction'
import type { ProductionListRecord } from './productionWorkspaceTypes'
import { ProductionHistoryButton } from './ProductionHistoryButton'
import { WorkspaceRowActionMenu } from './WorkspaceActionMenu'
import { WorkspaceActionButton } from './WorkspaceActionButton'

export const PRODUCTION_ACTION_COLUMN_WIDTH = 204

export function ProductionRowActions({ record, selected, rowHeight, blockedReason, saveBeforeAction, onAction }: {
  record: ProductionListRecord; selected: boolean; rowHeight: number; blockedReason?: string; saveBeforeAction?: boolean
  onAction: (task: ProductionRowTask) => void
}) {
  const task = productionRowActions(record).submit
  const label = task ? productionRowActionLabel(task) : ''
  return <WorkspaceRowActionMenu id={record.id} documentNo={record.businessId} sku={record.sku} cell={(contents) => <td data-production-actions data-production-onboarding="actions" style={{ height: rowHeight }} className={'sticky right-0 z-[3] px-2 text-center align-middle shadow-[-1px_0_0_var(--color-border),-4px_0_10px_-4px_rgb(31_35_41/0.12)] ' + workspaceStickyFill(selected ? 'selected' : 'default')}><div className="flex w-full items-center gap-2 [&>button:last-of-type]:ml-auto">{contents}</div></td>}>
    {task && <WorkspaceActionButton
      variant="primary" size="sm" icon={Send}
      className="h-auto! min-h-8 min-w-0 py-1 text-left leading-snug [&>svg]:shrink-0"
      title={blockedReason || (saveBeforeAction ? '保存后继续办理：' + label : label)}
      disabled={Boolean(blockedReason)}
      onClick={(event) => { event.stopPropagation(); onAction(task) }}
    >{label}</WorkspaceActionButton>}
    <ProductionHistoryButton record={record} />
  </WorkspaceRowActionMenu>
}
