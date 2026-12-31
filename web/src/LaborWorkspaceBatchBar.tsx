import { Check, FileOutput, Pencil, Plus, RefreshCw, RotateCcw, Send, TrendingUp, Trash2, Undo2, Zap } from 'lucide-react'
import { LABOR_BATCH_FINAL_RESULTS_MAX, type LaborBatchAction } from '../../shared/labor-actions'
import { LaborBatchSync } from './LaborBatchSync'
import { LaborExportAllButton } from './LaborExportAllButton'
import { WorkspaceActionButton as UiButton } from './WorkspaceActionButton'
import { WorkspaceBatchBar } from './WorkspaceListControls'
import { WorkspaceSelectionStatus, type useWorkspaceHeaderSelection } from './WorkspaceSelectAllCheckbox'
import { WorkspaceOperationDropdowns } from './WorkspaceOperationDropdowns'
import { WorkspaceCustomExportButton } from './WorkspaceCustomExportButton'

export const MAX_LABOR_DETAIL_EXPORT_RECORDS = 100

type Props = {
  scope?: string
  visibleFieldIds: string[]
  selectedIds: Set<string>
  selection: ReturnType<typeof useWorkspaceHeaderSelection>
  permissions: {
    canQuoterDetailExport: boolean; canReaderExport: boolean; canBatchFinalResults: boolean
    canQuoterBatch: boolean; canBossBatch: boolean; canCreateLaborEntry: boolean; canUpdateLabor: boolean
  }
  selectedActionBusy: boolean
  canActOnTarget: (ids: ReadonlySet<string>, action: LaborBatchAction | 'increase_labor' | 'delete') => boolean
  batchFinalBlocked: boolean
  batchFinalResultsStatusHint: string
  onCreate: () => void
  onUpdateLabor: (ids: Set<string>) => void
  onIncreaseLabor: (ids: Set<string>, singleRowTarget: boolean) => void
  onDeleteDirectLabor: (ids: Set<string>, singleRowTarget: boolean) => void
  onDetailExport: (ids: Set<string>) => void
  onFinalResults: (ids: Set<string>) => void
  onBatch: (action: LaborBatchAction, ids: Set<string>, options?: { urgent?: boolean }) => void
  onError: (message: string | null) => void
  onSynced: (ids: string[]) => void
}

export function LaborWorkspaceBatchBar({
  scope, visibleFieldIds, selectedIds, selection, permissions, selectedActionBusy, canActOnTarget, batchFinalBlocked, batchFinalResultsStatusHint,
  onCreate, onUpdateLabor, onIncreaseLabor, onDeleteDirectLabor, onDetailExport, onFinalResults, onBatch, onError, onSynced,
}: Props) {
  const { canQuoterDetailExport, canReaderExport, canBatchFinalResults, canQuoterBatch, canBossBatch, canCreateLaborEntry, canUpdateLabor } = permissions
  return <WorkspaceBatchBar label="批量工费操作" selectedIds={selectedIds}
    selection={<WorkspaceSelectionStatus snapshot={selection.snapshot} onClear={selection.clear} />}
    end={canCreateLaborEntry && <UiButton variant="primary" icon={Plus} onClick={onCreate}>新建工费单</UiButton>}>
    {({ ids, fromRow, singleRowTarget }) => {
      const subject = singleRowTarget ? '本工费' : '所选工费'
      const detailExportTooMany = ids.size > MAX_LABOR_DETAIL_EXPORT_RECORDS
      const finalLimitMessage = ids.size > LABOR_BATCH_FINAL_RESULTS_MAX
        ? `一次最多修改 ${LABOR_BATCH_FINAL_RESULTS_MAX} 条工费记录，请分批勾选`
        : ''
      const actionHint = (condition: string) => ids.size ? condition : '请先勾选工费记录'
      const canSubmit = canActOnTarget(ids, 'submit_review')
      const canUrgent = canActOnTarget(ids, 'urgent')
      const canApprove = canActOnTarget(ids, 'approve')
      const canReturnFollower = canActOnTarget(ids, 'return_to_follower')
      const canWithdrawReview = canActOnTarget(ids, 'withdraw_review')
      const canReturnQuoter = canActOnTarget(ids, 'return')
      const canWithdrawApproval = canActOnTarget(ids, 'withdraw_approval')
      const canIncrease = canActOnTarget(ids, 'increase_labor')
      const canDelete = canActOnTarget(ids, 'delete')
      const increaseHint = selectedActionBusy ? '正在办理工费单，请稍候'
        : !canIncrease ? actionHint(`${subject}单须通过审核，且当前身份有权办理`) : `按${subject}单新建涨价工费单`
      return <WorkspaceOperationDropdowns groups={{
        submit: (canQuoterBatch || canBossBatch) && <>
          {canQuoterBatch && <>
            <UiButton variant="primary" icon={Send} onClick={() => onBatch('submit_review', ids)}
              disabled={!canSubmit} title={actionHint(canSubmit ? '提交工费审核' : `${subject}不符合提交审核条件`)}>
              提交{subject}审核
            </UiButton>
            <UiButton variant="primary" icon={Zap} onClick={() => onBatch('submit_review', ids, { urgent: true })}
              disabled={!canSubmit} title={actionHint(canSubmit ? '加急提交工费审核' : `${subject}不符合提交审核条件`)}>
              加急提交{subject}审核
            </UiButton>
            <UiButton variant="primary" icon={Zap} onClick={() => onBatch('urgent', ids)}
              disabled={!canUrgent} title={actionHint(canUrgent ? '检查工费终审加急条件' : `${subject}不符合终审加急条件`)}>
              {singleRowTarget ? '加急本工费终审' : '工费终审加急'}
            </UiButton>
          </>}
          {canBossBatch && <UiButton variant="primary" icon={Check} onClick={() => onBatch('approve', ids)}
            disabled={!canApprove} title={actionHint(canApprove ? `审核通过${subject}` : `${subject}不符合审核通过条件`)}>
            审核通过{subject}
          </UiButton>}
        </>,
        export: <>
          {!fromRow && canReaderExport && <LaborExportAllButton enabled scope={scope} />}
          {canQuoterDetailExport && <UiButton icon={FileOutput} onClick={() => onDetailExport(ids)}
            disabled={!ids.size || detailExportTooMany}
            title={detailExportTooMany ? `一次最多导出 ${MAX_LABOR_DETAIL_EXPORT_RECORDS} 条费用明细` : actionHint(`导出${subject}记录的费用明细及图片`)}>
            导出{subject}费用明细
          </UiButton>}
          <WorkspaceCustomExportButton workspace="labor" selectedIds={ids} scope={scope}
            visibleFieldIds={visibleFieldIds} ready={ids.size > 0} currentRecord={singleRowTarget} />
        </>,
        edit: (canBatchFinalResults || canQuoterBatch) && <>
          {canBatchFinalResults && <UiButton variant="warning" icon={Pencil} onClick={() => onFinalResults(ids)}
            disabled={!ids.size || batchFinalBlocked || Boolean(finalLimitMessage)}
            title={finalLimitMessage || (batchFinalBlocked
              ? '上一批修改正在处理或等待重试，请先完成该批次'
              : actionHint(`修改${batchFinalResultsStatusHint}状态记录的核定工费、供应商版费与样品费`))}>
            {singleRowTarget ? '修改本工费单的核定工费、供应商版费与样品费' : '批量修改核定工费、供应商版费与样品费'}
          </UiButton>}
          {canQuoterBatch && <LaborBatchSync enabled selectedIds={ids} onError={onError} onSynced={onSynced} />}
        </>,
        copy: canQuoterBatch && <UiButton icon={TrendingUp} onClick={() => onIncreaseLabor(ids, singleRowTarget)}
          disabled={selectedActionBusy || !canIncrease} title={increaseHint}>
          按{subject}单新建涨价工费单
        </UiButton>,
        sendBack: (canQuoterBatch || canBossBatch || canUpdateLabor) && <>
          {canQuoterBatch && <>
            <UiButton variant="warning" icon={RotateCcw} onClick={() => onBatch('return_to_follower', ids)}
              disabled={!canReturnFollower} title={actionHint(canReturnFollower ? `退回${subject}给跟单员，需填写原因` : `${subject}不符合退回跟单条件`)}>
              退回{subject}给跟单员
            </UiButton>
            <UiButton variant="warning" icon={Undo2} onClick={() => onBatch('withdraw_review', ids)}
              disabled={!canWithdrawReview} title={actionHint(canWithdrawReview ? `撤回${subject}的终审申请` : `${subject}不符合撤回终审申请条件`)}>
              撤回{subject}的终审申请
            </UiButton>
          </>}
          {canBossBatch && <>
            <UiButton variant="warning" icon={RotateCcw} onClick={() => onBatch('return', ids)}
              disabled={!canReturnQuoter} title={actionHint(canReturnQuoter ? `退回${subject}给报价员，需填写原因` : `${subject}不符合退回报价条件`)}>
              退回{subject}给报价员
            </UiButton>
            <UiButton variant="warning" icon={Undo2} onClick={() => onBatch('withdraw_approval', ids)}
              disabled={!canWithdrawApproval} title={actionHint(canWithdrawApproval ? `撤销${subject}的审核通过结果` : `${subject}不符合撤销通过条件`)}>
              撤销{subject}的审核通过
            </UiButton>
          </>}
          {canUpdateLabor && <UiButton variant="warning" icon={RefreshCw} onClick={() => onUpdateLabor(ids)}
            disabled={!ids.size || singleRowTarget} title={singleRowTarget ? '更新工费需要先勾选工费记录' : actionHint('退回所选工费至工费核算，并通知本单报价员重新核算')}>
            退回所选工费重新核算
          </UiButton>}
        </>,
        delete: canQuoterBatch && <UiButton variant="danger" icon={Trash2} onClick={() => onDeleteDirectLabor(ids, singleRowTarget)}
          disabled={!canDelete || selectedActionBusy}
          title={actionHint(canDelete ? '彻底删除可删除的设计开发工费单' : `${subject}不符合删除条件`)}>
          彻底删除{singleRowTarget ? '本' : '所选'}设计开发工费单
        </UiButton>,
      }} />
    }}
  </WorkspaceBatchBar>
}
