import { workspaceStickyFill } from './workspaceStickyColumns'
import { productionRowActions, type ProductionRowTask } from './productionRowAction'
import type { ProductionListRecord } from './productionWorkspaceTypes'
import { ProductionHistoryButton } from './ProductionHistoryButton'

export const PRODUCTION_ACTION_COLUMN_WIDTH = 160

export function ProductionRowActions({ record, selected, rowHeight, blockedReason, onAction }: { record: ProductionListRecord; selected: boolean; rowHeight: number; blockedReason?: string; onAction: (task: ProductionRowTask) => void }) {
  const tasks = productionRowActions(record)
  const recordLabel = record.businessId || record.id
  return <td data-production-actions style={{ height: rowHeight }} className={'sticky right-0 z-[3] px-2 text-center align-middle shadow-[-1px_0_0_#dce5e6] ' + workspaceStickyFill(selected ? 'selected' : 'default')}>
    <div className="inline-flex items-center justify-center gap-1">
      <button type="button" aria-label={'提交 ' + recordLabel} title={blockedReason || tasks.submit?.label || '当前环节无可执行的提交操作'} disabled={Boolean(blockedReason) || !tasks.submit} onClick={(event) => { event.stopPropagation(); if (tasks.submit) onAction(tasks.submit) }} onDoubleClick={(event) => event.stopPropagation()} className="inline-flex min-h-8 items-center justify-center rounded px-2 text-sm font-medium text-[#087f68] enabled:hover:bg-[#e8f5ef] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087f68] disabled:cursor-not-allowed disabled:text-[#9ca7ad]">提交</button>
      <button type="button" aria-label={'作废 ' + recordLabel} title={blockedReason || tasks.void?.label || '当前环节无可执行的作废操作'} disabled={Boolean(blockedReason) || !tasks.void} onClick={(event) => { event.stopPropagation(); if (tasks.void) onAction(tasks.void) }} onDoubleClick={(event) => event.stopPropagation()} className="inline-flex min-h-8 items-center justify-center rounded px-2 text-sm font-medium text-[#c43838] enabled:hover:bg-[#fff0f0] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c43838] disabled:cursor-not-allowed disabled:text-[#9ca7ad]">作废</button>
      <ProductionHistoryButton record={record} />
    </div>
  </td>
}
