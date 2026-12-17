import { ArrowLeftRight, Pencil } from 'lucide-react'
import { UiButton } from './UiButton'
import { LaborWorkflowActions } from './LaborWorkflowActions'
import type { LaborDetail } from './laborTypes'
import { DetailSaveFeedback } from './DetailSaveFeedback'
import type { DetailSaveOutcome } from './useDetailSaveFeedback'

export function LaborDetailToolbar({ detail, roleCodes, currentUnionId, saving, dirty, saveOutcome, autoSave, editAllowed, editMode, onEdit, allowSave, canSyncQuote, onSyncQuote, onSave, onAction }: {
  detail: LaborDetail
  roleCodes: string[]
  currentUnionId: string | null
  saving: boolean
  dirty: boolean
  saveOutcome: DetailSaveOutcome
  autoSave: boolean
  editAllowed: boolean
  editMode: boolean
  onEdit: () => void
  allowSave: boolean
  canSyncQuote: boolean
  onSyncQuote: () => void
  onSave: () => void
  onAction: Parameters<typeof LaborWorkflowActions>[0]['onAction']
}) {
  return <>
    {allowSave && <DetailSaveFeedback dirty={dirty} saving={saving} outcome={saveOutcome} autoSave={autoSave} />}
    {editAllowed && !editMode && <UiButton icon={Pencil} variant="secondary" disabled={saving} onClick={onEdit}>编辑</UiButton>}
    <LaborWorkflowActions
      roleCodes={roleCodes} laborStatus={detail.laborStatus}
      allowBitableUpdate={detail.canUpdateBitableLabor === true}
      assignedQuoterUnionId={detail.quoter?.unionId} currentUnionId={currentUnionId}
      saving={saving} allowSaveOverride={allowSave}
      withdrawDisabledReason={detail.laborStatus === '老板审核' && detail.bossSavedAfterSubmit ? '老板已保存过该工费，不能撤回审核' : null}
      leading={canSyncQuote ? <UiButton aria-label="复用其他工费明细" title="复用其他工费明细" disabled={saving} icon={ArrowLeftRight} onClick={onSyncQuote}>复用工费明细</UiButton> : null}
      onSave={onSave} onAction={onAction}
    />
  </>
}
