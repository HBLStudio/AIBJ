import { useState, type ReactNode } from 'react'
import { Check, RefreshCw, RotateCcw, Save, Send, TrendingUp, Undo2, Zap, type LucideIcon } from 'lucide-react'
import { laborActionAllowed, laborReasonRequired, type LaborWorkspaceAction } from '../../shared/labor-actions'
import { ConfirmDialog } from './ConfirmDialog'
import { UiButton } from './UiButton'
import { UiSplitButton } from './UiSplitButton'
import { LABOR_DETAIL_TOOLBAR_ORDER, laborToolbarActionVariant } from './workspaceActionBar'

const actionLabels: Record<LaborWorkspaceAction, string> = {
  save: '保存',
  withdraw_review: '撤回工费审核',
  withdraw_approval: '撤回工费审核',
  submit_review: '提交审核',
  urgent: '加急',
  approve: '工费审核通过',
  return: '工费退回报价',
  return_to_follower: '工费退回跟单',
  update_labor: '更新工费',
  increase_labor: '涨价工费',
}

const actionIcons: Partial<Record<LaborWorkspaceAction, LucideIcon>> = {
  save: Save,
  submit_review: Send,
  urgent: Zap,
  approve: Check,
  return: RotateCcw,
  return_to_follower: RotateCcw,
  withdraw_review: Undo2,
  withdraw_approval: Undo2,
  update_labor: RefreshCw,
  increase_labor: TrendingUp,
}

const confirmCopy: Partial<Record<LaborWorkspaceAction, { title: string; message: string; confirmLabel: string }>> = {
  withdraw_review: { title: '撤回工费审核', message: '撤回后该工费将回到工费报价处理，可再次编辑后提交。', confirmLabel: '撤回工费审核' },
  withdraw_approval: { title: '撤回工费审核', message: '撤回后该工费将回到老板审核，合同下单状态改为已撤回；只有老板再次完成工费审核后才能导出下发合同。', confirmLabel: '撤回工费审核' },
  return: { title: '工费退回报价', message: '请填写工费退回报价的原因后再继续。', confirmLabel: '工费退回报价' },
  return_to_follower: { title: '工费退回跟单', message: '请填写工费退回跟单的原因后再继续。', confirmLabel: '工费退回跟单' },
  update_labor: { title: '更新工费', message: '更新工费后，本记录回到报价处理，合同状态先变为已撤回；重新审核通过后，原已下发合同才会变为已变更。', confirmLabel: '更新工费' },
  increase_labor: { title: '涨价工费', message: '将复制当前工费审核记录并新建涨价工费，原记录和合同状态不变。', confirmLabel: '涨价工费' },
}

const iconButtonClass = 'grid size-8 place-items-center rounded-md text-[#087f68] hover:bg-[#eaf8f3] disabled:cursor-not-allowed disabled:opacity-50'

export function LaborWorkflowActions({
  roleCodes,
  laborStatus,
  assignedQuoterUnionId,
  currentUnionId,
  saving = false,
  busy = false,
  statusMessage,
  variant = 'toolbar',
  leading,
  withdrawDisabledReason = null,
  onSave,
  allowSaveOverride = false,
  onAction,
}: {
  roleCodes: Iterable<string>
  laborStatus: string | null
  assignedQuoterUnionId?: string | null
  currentUnionId?: string | null
  saving?: boolean
  busy?: boolean
  statusMessage?: string | null
  variant?: 'toolbar' | 'row'
  leading?: ReactNode
  withdrawDisabledReason?: string | null
  onSave?: () => void | Promise<void>
  allowSaveOverride?: boolean
  onAction: (action: Exclude<LaborWorkspaceAction, 'save'>, reason?: string, options?: { urgent?: boolean }) => void | Promise<void>
}) {
  const [pending, setPending] = useState<Exclude<LaborWorkspaceAction, 'save'> | null>(null)
  const disabled = saving || busy
  const options = { actorUnionId: currentUnionId, assignedQuoterUnionId }
  const allowed = (action: LaborWorkspaceAction) => laborActionAllowed(roleCodes, action, laborStatus, options)
  const withdrawBlocked = Boolean(withdrawDisabledReason)
  const toolbarActions = LABOR_DETAIL_TOOLBAR_ORDER.filter((action) => {
    if (variant !== 'toolbar') return false
    if (action === 'save') return (allowed('save') || allowSaveOverride) && Boolean(onSave)
    return allowed(action)
  })
  const rowActions = (['update_labor', 'increase_labor'] as const).filter((action) => variant === 'row' && allowed(action))
  const run = (action: Exclude<LaborWorkspaceAction, 'save'>, reason?: string, actionOptions?: { urgent?: boolean }) => {
    setPending(null)
    void onAction(action, reason, actionOptions)
  }
  const confirm = pending ? confirmCopy[pending] : null
  if (variant === 'row' && rowActions.length === 0 && !pending) return null
  return (
    <>
      {variant === 'toolbar' && leading}
      {toolbarActions.map((action) => {
        const Icon = actionIcons[action]
        if (action === 'save') {
          return <UiButton key={action} variant={laborToolbarActionVariant(action)} icon={Icon} disabled={disabled} onClick={() => void onSave?.()}>{saving ? '保存中...' : actionLabels.save}</UiButton>
        }
        if (action === 'submit_review') {
          return (
            <UiSplitButton
              key={action}
              variant={laborToolbarActionVariant(action)}
              icon={Icon}
              disabled={disabled}
              label={actionLabels.submit_review}
              menuAriaLabel="加急提交"
              items={[{ label: '加急提交', onSelect: () => run('submit_review', undefined, { urgent: true }) }]}
              onClick={() => run('submit_review')}
            />
          )
        }
        const blocked = action === 'withdraw_review' && withdrawBlocked
        return (
          <UiButton
            key={action}
            variant={laborToolbarActionVariant(action)}
            icon={Icon}
            disabled={disabled || blocked}
            aria-label={actionLabels[action]}
            title={(action === 'withdraw_review' && withdrawDisabledReason) || actionLabels[action]}
            onClick={() => {
              if (confirmCopy[action]) setPending(action)
              else void run(action)
            }}
          >{actionLabels[action]}</UiButton>
        )
      })}
      {rowActions.map((action) => {
        const Icon = actionIcons[action]
        if (!Icon) return null
        return (
          <button
            key={action}
            type="button"
            disabled={disabled}
            aria-label={actionLabels[action]}
            title={actionLabels[action]}
            onClick={(event) => {
              event.stopPropagation()
              if (confirmCopy[action]) setPending(action)
              else void run(action)
            }}
            className={iconButtonClass}
          ><Icon size={15} /></button>
        )
      })}
      {variant === 'toolbar' && statusMessage && <span role="status" className="text-sm text-[#087f68]">{statusMessage}</span>}
      {pending && confirm && (
        <ConfirmDialog
          title={confirm.title}
          message={confirm.message}
          confirmLabel={confirm.confirmLabel}
          variant={pending === 'return' || pending === 'return_to_follower' || pending === 'withdraw_review' || pending === 'withdraw_approval' ? 'warning' : 'primary'}
          reasonRequired={laborReasonRequired(pending)}
          busy={false}
          onCancel={() => setPending(null)}
          onConfirm={(reason) => { void run(pending, reason) }}
        />
      )}
    </>
  )
}
