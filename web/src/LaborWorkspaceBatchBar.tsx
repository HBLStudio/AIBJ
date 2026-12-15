import { Check, FileOutput, Pencil, Plus, RotateCcw, Send, Undo2, Zap } from 'lucide-react'
import { LABOR_BATCH_FINAL_RESULTS_MAX, type LaborBatchAction } from '../../shared/labor-actions'
import { LaborBatchSync } from './LaborBatchSync'
import { LaborExportAllButton } from './LaborExportAllButton'
import { WorkspaceActionButton as UiButton } from './WorkspaceActionButton'
import { UiSplitButton } from './UiSplitButton'
import { WorkspaceBatchBar } from './WorkspaceListControls'
import { WorkspaceSelectionStatus, type useWorkspaceHeaderSelection } from './WorkspaceSelectAllCheckbox'
import { useWorkspaceActionMenu } from './workspaceActionMenuContext'

export const MAX_LABOR_READER_EXPORT_RECORDS = 5000
export const MAX_LABOR_DETAIL_EXPORT_RECORDS = 100

type Props = {
  scope?: string
  selectedIds: Set<string>
  selectedStatusesOnPage?: Array<string | null>
  selection: ReturnType<typeof useWorkspaceHeaderSelection>
  permissions: {
    canQuoterDetailExport: boolean; canReaderExport: boolean; canBatchFinalResults: boolean
    canQuoterBatch: boolean; canBossBatch: boolean; canCreateLaborEntry: boolean
  }
  batchFinalBlocked: boolean
  batchFinalResultsStatusHint: string
  onCreate: () => void
  onDetailExport: () => void
  onReaderExport: () => void
  onFinalResults: () => void
  onBatch: (action: LaborBatchAction, options?: { urgent?: boolean }) => void
  onError: (message: string | null) => void
  onSynced: (ids: string[]) => void
}

export function LaborWorkspaceBatchBar({
  scope, selectedIds, selectedStatusesOnPage, selection, permissions, batchFinalBlocked, batchFinalResultsStatusHint,
  onCreate, onDetailExport, onReaderExport, onFinalResults, onBatch, onError, onSynced,
}: Props) {
  const menu = useWorkspaceActionMenu()
  const contextMenu = Boolean(menu)
  const { canQuoterDetailExport, canReaderExport, canBatchFinalResults, canQuoterBatch, canBossBatch, canCreateLaborEntry } = permissions
  const readerExportTooMany = selectedIds.size > MAX_LABOR_READER_EXPORT_RECORDS
  const detailExportTooMany = selectedIds.size > MAX_LABOR_DETAIL_EXPORT_RECORDS
  const finalLimitMessage = selectedIds.size > LABOR_BATCH_FINAL_RESULTS_MAX ? `一次最多修改 ${LABOR_BATCH_FINAL_RESULTS_MAX} 条工费记录，请分批勾选` : ''
  const actionHint = (condition: string) => selectedIds.size ? condition : '请先勾选工费记录'
  const allSelectedOnPage = selection.snapshot.offPageCount === 0 && selectedIds.size > 0 && Array.isArray(selectedStatusesOnPage)
  const hasStatus = (...statuses: string[]) => !allSelectedOnPage || selectedStatusesOnPage!.some((s) => s !== null && statuses.includes(s))
  const canSubmitSelected = hasStatus('报价处理', '退回报价')
  const canBossReviewSelected = hasStatus('老板审核')
  const canReturnFollowerSelected = hasStatus('报价处理', '退回报价')
  const canWithdrawApprovalSelected = hasStatus('审核通过')
  return <WorkspaceBatchBar label="批量工费操作" selectedCount={selectedIds.size} listActions={<LaborExportAllButton enabled={canReaderExport} scope={scope} />} selection={<WorkspaceSelectionStatus snapshot={selection.snapshot} extra={canReaderExport && readerExportTooMany ? `，一次最多 ${MAX_LABOR_READER_EXPORT_RECORDS} 条` : undefined} onClear={selection.clear} />} end={canCreateLaborEntry ? <UiButton variant="primary" icon={Plus} className="shrink-0 self-end md:self-auto" onClick={onCreate}>新建工费单</UiButton> : undefined}>
    {canQuoterDetailExport && <UiButton disabled={!selectedIds.size || detailExportTooMany} title={detailExportTooMany ? `一次最多导出 ${MAX_LABOR_DETAIL_EXPORT_RECORDS} 条费用明细` : actionHint('导出所选工费记录的费用明细及图片')} icon={FileOutput} onClick={onDetailExport}>{contextMenu ? '批量导出费用明细' : '导出费用明细'}</UiButton>}
    {canReaderExport && <UiButton disabled={!selectedIds.size || readerExportTooMany} title={readerExportTooMany ? `一次最多导出 ${MAX_LABOR_READER_EXPORT_RECORDS} 条工费` : actionHint('按模板导出所选工费（不含图片）')} icon={FileOutput} onClick={onReaderExport}>{contextMenu ? '批量导出勾选（无图）' : '导出勾选（无图）'}</UiButton>}
    {canBatchFinalResults && <UiButton disabled={!selectedIds.size || batchFinalBlocked || Boolean(finalLimitMessage)} title={finalLimitMessage || (batchFinalBlocked ? '上一批修改正在处理或等待重试，请先完成该批次' : actionHint(`批量修改${batchFinalResultsStatusHint}状态记录的核定工费与供应商版费`))} icon={Pencil} onClick={onFinalResults}>批量改终价/版费</UiButton>}
    {canBatchFinalResults && finalLimitMessage && <span className="text-xs text-danger">{finalLimitMessage}</span>}
    {canQuoterBatch && <UiSplitButton disabled={!selectedIds.size || !canSubmitSelected} title={!selectedIds.size ? '请先勾选工费记录' : !canSubmitSelected ? '所选工费均不在工费核算中或已退回核算状态' : undefined} icon={Send} label={contextMenu ? '批量提交审核' : '提交审核'} menuAriaLabel="加急提交" items={[{ label: contextMenu ? '批量加急提交' : '加急提交', icon: Zap, onSelect: () => onBatch('submit_review', { urgent: true }) }]} onClick={() => onBatch('submit_review')} />}
    {canQuoterBatch && <UiButton disabled={!selectedIds.size || !canBossReviewSelected} title={!selectedIds.size ? '请先勾选工费记录' : !canBossReviewSelected ? '所选工费均不在工费终审中，无法加急' : '检查所选记录的加急条件'} icon={Zap} onClick={() => onBatch('urgent')}>{contextMenu ? '批量加急' : '加急'}</UiButton>}
    {canBossBatch && <UiButton disabled={!selectedIds.size || !canBossReviewSelected} title={!selectedIds.size ? '请先勾选工费记录' : !canBossReviewSelected ? '所选工费均不在工费终审中，无法审核通过' : '检查所选记录的审核状态'} icon={Check} onClick={() => onBatch('approve')}>{contextMenu ? '批量审核通过' : '审核通过'}</UiButton>}
    <LaborBatchSync enabled={canQuoterBatch} selectedIds={selectedIds} onError={onError} onSynced={onSynced} />
    {canQuoterBatch && <UiButton variant="warning" disabled={!selectedIds.size || !canReturnFollowerSelected} title={!selectedIds.size ? '请先勾选工费记录' : !canReturnFollowerSelected ? '所选工费均不可退回跟单' : '退回所选工费至跟单，需填写原因'} icon={RotateCcw} onClick={() => onBatch('return_to_follower')}>{contextMenu ? '批量退回跟单' : '退回跟单'}</UiButton>}
    {canBossBatch && <UiButton variant="warning" disabled={!selectedIds.size || !canBossReviewSelected} title={!selectedIds.size ? '请先勾选工费记录' : !canBossReviewSelected ? '所选工费均不在工费终审中，无法退回报价员' : '退回所选工费至报价员，需填写原因'} icon={RotateCcw} onClick={() => onBatch('return')}>{contextMenu ? '批量退回报价员' : '退回报价员'}</UiButton>}
    {canQuoterBatch && <UiButton variant="warning" disabled={!selectedIds.size || !canBossReviewSelected} title={!selectedIds.size ? '请先勾选工费记录' : !canBossReviewSelected ? '所选工费均不在工费终审中，无法撤回提交' : '检查所选记录是否允许撤回提交'} icon={Undo2} onClick={() => onBatch('withdraw_review')}>{contextMenu ? '批量撤回提交' : '撤回提交'}</UiButton>}
    {canBossBatch && <UiButton variant="warning" disabled={!selectedIds.size || !canWithdrawApprovalSelected} title={!selectedIds.size ? '请先勾选工费记录' : !canWithdrawApprovalSelected ? '所选工费均未审核通过，无法撤销通过' : '检查所选记录是否允许撤销通过结果'} icon={Undo2} onClick={() => onBatch('withdraw_approval')}>{contextMenu ? '批量撤销通过' : '撤销通过'}</UiButton>}

  </WorkspaceBatchBar>
}
