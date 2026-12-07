import { Check, FileOutput, Pencil, Plus, RotateCcw, Send, Undo2, Zap } from 'lucide-react'
import type { LaborBatchAction } from '../../shared/labor-actions'
import { LaborBatchSync } from './LaborBatchSync'
import { LaborExportAllButton } from './LaborExportAllButton'
import { WorkspaceActionButton as UiButton } from './WorkspaceActionButton'
import { UiSplitButton } from './UiSplitButton'
import { WorkspaceBatchBar } from './WorkspaceListControls'
import { WorkspaceSelectionStatus, type useWorkspaceHeaderSelection } from './WorkspaceSelectAllCheckbox'

export const MAX_LABOR_READER_EXPORT_RECORDS = 5000
export const MAX_LABOR_DETAIL_EXPORT_RECORDS = 100

type Props = {
  scope?: string
  selectedIds: Set<string>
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
  scope, selectedIds, selection, permissions, batchFinalBlocked, batchFinalResultsStatusHint,
  onCreate, onDetailExport, onReaderExport, onFinalResults, onBatch, onError, onSynced,
}: Props) {
  const { canQuoterDetailExport, canReaderExport, canBatchFinalResults, canQuoterBatch, canBossBatch, canCreateLaborEntry } = permissions
  const readerExportTooMany = selectedIds.size > MAX_LABOR_READER_EXPORT_RECORDS
  const detailExportTooMany = selectedIds.size > MAX_LABOR_DETAIL_EXPORT_RECORDS
  const actionHint = (condition: string) => selectedIds.size ? condition : '请先勾选工费记录'
  return <WorkspaceBatchBar label="批量工费操作" selection={<WorkspaceSelectionStatus snapshot={selection.snapshot} extra={canReaderExport && readerExportTooMany ? `，一次最多 ${MAX_LABOR_READER_EXPORT_RECORDS} 条` : undefined} onClear={selection.clear} />} end={canCreateLaborEntry ? <UiButton variant="primary" icon={Plus} className="shrink-0 self-end md:self-auto" onClick={onCreate}>新建工费单</UiButton> : undefined}>
    {canQuoterDetailExport && <UiButton disabled={!selectedIds.size || detailExportTooMany} title={detailExportTooMany ? `一次最多导出 ${MAX_LABOR_DETAIL_EXPORT_RECORDS} 条费用明细` : actionHint('导出所选工费记录的费用明细及图片')} icon={FileOutput} onClick={onDetailExport}>导出费用明细</UiButton>}
    {canReaderExport && <UiButton disabled={!selectedIds.size || readerExportTooMany} title={readerExportTooMany ? `一次最多导出 ${MAX_LABOR_READER_EXPORT_RECORDS} 条工费` : actionHint('按模板导出所选工费（不含图片）')} icon={FileOutput} onClick={onReaderExport}>导出勾选（无图）</UiButton>}
    <LaborExportAllButton enabled={canReaderExport} scope={scope} />
    {canBatchFinalResults && <UiButton disabled={!selectedIds.size || batchFinalBlocked} title={batchFinalBlocked ? '上一批修改正在处理或等待重试，请先完成该批次' : actionHint(`批量修改${batchFinalResultsStatusHint}状态记录的核定工费与供应商版费`)} icon={Pencil} onClick={onFinalResults}>批量改终价/版费</UiButton>}
    {canQuoterBatch && <UiSplitButton disabled={!selectedIds.size} icon={Send} label="提交审核" menuAriaLabel="加急提交" items={[{ label: '加急提交', onSelect: () => onBatch('submit_review', { urgent: true }) }]} onClick={() => onBatch('submit_review')} />}
    {canQuoterBatch && <UiButton disabled={!selectedIds.size} title={actionHint('检查所选记录的加急条件')} icon={Zap} onClick={() => onBatch('urgent')}>加急</UiButton>}
    {canBossBatch && <UiButton disabled={!selectedIds.size} title={actionHint('检查所选记录的审核状态')} icon={Check} onClick={() => onBatch('approve')}>审核通过</UiButton>}
    <LaborBatchSync enabled={canQuoterBatch} selectedIds={selectedIds} onError={onError} onSynced={onSynced} />
    {canQuoterBatch && <UiButton variant="warning" disabled={!selectedIds.size} title={actionHint('退回所选工费至跟单，需填写原因')} icon={RotateCcw} onClick={() => onBatch('return_to_follower')}>退回跟单</UiButton>}
    {canBossBatch && <UiButton variant="warning" disabled={!selectedIds.size} title={actionHint('退回所选工费至报价员，需填写原因')} icon={RotateCcw} onClick={() => onBatch('return')}>退回报价员</UiButton>}
    {canQuoterBatch && <UiButton variant="warning" disabled={!selectedIds.size} title={actionHint('检查所选记录是否允许撤回提交')} icon={Undo2} onClick={() => onBatch('withdraw_review')}>撤回提交</UiButton>}
    {canBossBatch && <UiButton variant="warning" disabled={!selectedIds.size} title={actionHint('检查所选记录是否允许撤销通过结果')} icon={Undo2} onClick={() => onBatch('withdraw_approval')}>撤销通过</UiButton>}

  </WorkspaceBatchBar>
}
