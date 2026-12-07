import { CornerUpLeft } from 'lucide-react'
import type { ProductionRowTask } from './productionRowAction'
import { WorkspaceIconAction } from './WorkspaceActionButton'
import { useWorkspaceActionMenu } from './workspaceActionMenuContext'

export function ProductionReturnActions({ recordLabel, returnTask, withdrawalTask, blockedReason, onAction }: { recordLabel: string; returnTask: ProductionRowTask | null; withdrawalTask: ProductionRowTask | null; blockedReason?: string; onAction: (task: ProductionRowTask) => void }) {
  const task = withdrawalTask || returnTask
  const menu = useWorkspaceActionMenu()
  if (menu && !task) return null
  return <WorkspaceIconAction menuLabel={task?.label ?? '退回或撤回'} warning aria-label={'退回或撤回 ' + recordLabel} title={blockedReason || task?.label || '当前流程没有可退回或撤回的操作'} disabled={Boolean(blockedReason) || !task} onClick={(event) => {
    event.stopPropagation()
    if (task) onAction(task)
  }} onDoubleClick={(event) => event.stopPropagation()} className="grid size-8 shrink-0 place-items-center rounded text-[#b7791f] enabled:hover:bg-[#fff6e6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b7791f] disabled:cursor-not-allowed disabled:text-[#9ca7ad]"><CornerUpLeft size={16} aria-hidden="true" /></WorkspaceIconAction>
}
