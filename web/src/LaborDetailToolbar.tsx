import { ArrowLeftRight, Pencil } from 'lucide-react'
import { UiButton } from './UiButton'
import { LaborWorkflowActions } from './LaborWorkflowActions'
import type { LaborDetail } from './laborTypes'

export function LaborDetailToolbar({ detail, roleCodes, currentUnionId, saving, editAllowed, editMode, onEdit, allowSave, canSyncQuote, onSyncQuote, onSave, onAction }: {
  detail: LaborDetail
  roleCodes: string[]
  currentUnionId: string | null
  saving: boolean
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
    {editAllowed && !editMode && <UiButton icon={Pencil} variant="secondary" disabled={saving} onClick={onEdit}>编辑</UiButton>}
    <LaborWorkflowActions
      roleCodes={roleCodes} laborStatus={detail.laborStatus}
      assignedQuoterUnionId={detail.quoter?.unionId} currentUnionId={currentUnionId}
      saving={saving} allowSaveOverride={allowSave}
      withdrawDisabledReason={detail.laborStatus === '老板审核' && detail.bossSavedAfterSubmit ? '老板已保存过该工费，不能撤回审核' : null}
      leading={canSyncQuote ? <UiButton aria-label="从其他报价同步" title="从其他报价同步" disabled={saving} icon={ArrowLeftRight} onClick={onSyncQuote}>同步报价</UiButton> : null}
      onSave={onSave} onAction={onAction}
    />
  </>
}
