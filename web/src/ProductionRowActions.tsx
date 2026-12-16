import { Ban, Copy, FileCheck2, FileSearch, RefreshCw, RotateCw, Send } from 'lucide-react'
import { workspaceStickyFill } from './workspaceStickyColumns'
import { productionRowActions, type ProductionRowTask } from './productionRowAction'
import type { ProductionListRecord } from './productionWorkspaceTypes'
import { ProductionHistoryButton } from './ProductionHistoryButton'
import { ProductionReturnActions } from './ProductionReturnActions'
import { WorkspaceRowActionMenu } from './WorkspaceActionMenu'
import { WorkspaceIconAction } from './WorkspaceActionButton'
import { useWorkspaceActionMenu } from './workspaceActionMenuContext'

export const PRODUCTION_ACTION_COLUMN_WIDTH = 264

export function ProductionRowActions({ record, selected, rowHeight, expanded = true, blockedReason, saveBeforeAction, onCopy, onAction, onUpdateLabor, onDetail }: { record: ProductionListRecord; selected: boolean; rowHeight: number; expanded?: boolean; blockedReason?: string; saveBeforeAction?: boolean; onCopy?: () => void; onAction: (task: ProductionRowTask) => void; onUpdateLabor?: () => void; onDetail: () => void }) {
  const tasks = productionRowActions(record)
  const recordLabel = record.businessId || record.id
  const menu = useWorkspaceActionMenu()
  const compactRow = menu?.mode === 'row-batch'
  return <WorkspaceRowActionMenu id={record.id} documentNo={record.businessId} sku={record.sku} cell={(contents) => <td data-production-actions data-production-onboarding="actions" style={{ height: rowHeight }} className={'sticky right-0 z-[3] px-2 text-center align-middle shadow-[-1px_0_0_var(--color-border),-4px_0_10px_-4px_rgb(31_35_41/0.12)] ' + workspaceStickyFill(selected ? 'selected' : 'default')}><div className="inline-flex items-center justify-center gap-1">{contents}</div></td>}>
      {!compactRow && (!menu || tasks.submit) && <WorkspaceIconAction menuLabel={tasks.submit?.label ?? '提交'} accent aria-label={'提交 ' + recordLabel} title={blockedReason || (saveBeforeAction && tasks.submit ? '保存后继续办理：' + tasks.submit.label : '') || tasks.submit?.label || '当前环节无可执行的提交操作'} disabled={Boolean(blockedReason) || !tasks.submit} onClick={(event) => { event.stopPropagation(); if (tasks.submit) onAction(tasks.submit) }} onDoubleClick={(event) => event.stopPropagation()} className="grid size-8 shrink-0 place-items-center rounded text-brand enabled:hover:bg-brand-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:text-[#9ca7ad]"><Send size={16} aria-hidden="true" /></WorkspaceIconAction>}
      {(expanded || menu) && <>
      <ProductionReturnActions recordLabel={recordLabel} returnTask={tasks.return} withdrawalTask={tasks.withdraw} blockedReason={blockedReason} onAction={onAction} />
      {!compactRow && onUpdateLabor && <WorkspaceIconAction data-production-preserve-rows menuLabel="更新工费" aria-label={'更新工费 ' + recordLabel} title={blockedReason || '更新工费'} disabled={Boolean(blockedReason)}
        onClick={event => { event.stopPropagation(); onUpdateLabor() }} className="grid size-8 shrink-0 place-items-center rounded text-brand enabled:hover:bg-brand-surface disabled:cursor-not-allowed disabled:text-[#9ca7ad]"><RefreshCw size={16} aria-hidden="true" /></WorkspaceIconAction>}
      {!compactRow && (!menu || tasks.void) && <WorkspaceIconAction menuLabel={tasks.void?.label ?? '作废'} danger={tasks.void?.action !== 'resubmit'} aria-label={(tasks.void?.action === 'resubmit' ? '再次提交 ' : '作废 ') + recordLabel} title={blockedReason || (saveBeforeAction && tasks.void ? '保存后继续办理：' + tasks.void.label : '') || tasks.void?.label || '当前环节无可执行的作废操作'} disabled={Boolean(blockedReason) || !tasks.void} onClick={(event) => { event.stopPropagation(); if (tasks.void) onAction(tasks.void) }} onDoubleClick={(event) => event.stopPropagation()} className="grid size-8 shrink-0 place-items-center rounded text-[#c43838] enabled:hover:bg-[#fff0f0] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c43838] disabled:cursor-not-allowed disabled:text-[#9ca7ad]">{tasks.void?.action === 'resubmit' ? <RotateCw size={16} aria-hidden="true" /> : <Ban size={16} aria-hidden="true" />}</WorkspaceIconAction>}
      {(!menu || tasks.close) && <WorkspaceIconAction menuLabel={tasks.close?.label ?? '申请结单'} aria-label={(tasks.close?.label ?? '申请结单') + ' ' + recordLabel} title={blockedReason || tasks.close?.label || '当前环节无可执行的结单操作'} disabled={Boolean(blockedReason) || !tasks.close} onClick={(event) => { event.stopPropagation(); if (tasks.close) onAction(tasks.close) }} onDoubleClick={(event) => event.stopPropagation()} className="grid size-8 shrink-0 place-items-center rounded text-brand enabled:hover:bg-brand-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:text-[#9ca7ad]"><FileCheck2 size={16} aria-hidden="true" /></WorkspaceIconAction>}
      {(!menu || onCopy) && <WorkspaceIconAction menuLabel="复制为新生产单" aria-label={'复制 ' + recordLabel} title={blockedReason || (!onCopy ? '仅业务员可以复制本人归属的生产单' : '复制为新生产单')} disabled={Boolean(blockedReason) || !onCopy} onClick={(event) => { event.stopPropagation(); onCopy?.() }} className="grid size-8 place-items-center rounded text-brand enabled:hover:bg-brand-surface disabled:cursor-not-allowed disabled:text-[#9ca7ad]"><Copy size={16} /></WorkspaceIconAction>}
      </>}
      <WorkspaceIconAction data-production-detail-trigger menuLabel="查看详情" aria-label={'查看生产单详情 ' + recordLabel} title={blockedReason || '查看详情，可连续查看本页生产单'} disabled={Boolean(blockedReason)}
        onClick={event => { event.stopPropagation(); onDetail() }} className="grid size-8 shrink-0 place-items-center rounded text-brand enabled:hover:bg-brand-surface disabled:cursor-not-allowed disabled:text-muted"><FileSearch size={16} aria-hidden="true" /></WorkspaceIconAction>
      <ProductionHistoryButton record={record} />
  </WorkspaceRowActionMenu>
}
