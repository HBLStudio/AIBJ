import { useDetailErrorNotification } from './DetailErrorNotifications'
import { createPortal } from 'react-dom'
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { ArrowRightLeft, Check, RotateCcw, Send, X, Zap } from 'lucide-react'
import { UiButton } from './UiButton'
import { UiSplitButton } from './UiSplitButton'
import { QuoteAssigneePicker, type QuoteAssigneeOption } from './QuoteAssigneePicker'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { useOperationCenter, useOperationNotify } from './OperationCenter'
import { requestQuoteActionWithReconciliation } from './quoteActionReconcile'
import { advanceToNextWorkflowRecord } from './workflowNext'

type WorkflowAction = 'submit_review' | 'approve' | 'return' | 'transfer'
type QuoteUrgentQuota = { limit: number; used: number; remaining: number }

type QuoteWorkflowActionsProps = {
  recordId: string
  recordTitle?: string | null
  status: string
  roles: string[]
  enabled: boolean
  canEdit: boolean
  compact?: boolean
  beforeAction?: () => Promise<boolean>
  onCompleted: () => void
}

function actionAllowed(roles: string[], action: 'submit_review' | 'approve') {
  return roles.includes('super_admin') || (action === 'submit_review' ? roles.includes('sales') : roles.includes('quoter'))
}

export function QuoteWorkflowActions({ recordId, recordTitle, status, roles, enabled, canEdit, compact = false, beforeAction, onCompleted }: QuoteWorkflowActionsProps) {
  const [dialogOpen, setDialogOpen] = useState(false)
  const [selectedAction, setSelectedAction] = useState<WorkflowAction>('approve')
  const [targetUnionId, setTargetUnionId] = useState('')
  const [quoters, setQuoters] = useState<QuoteAssigneeOption[]>([])
  const [defaultUnionId, setDefaultUnionId] = useState('')
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const notificationErrors = useDetailErrorNotification(error, '报价处理失败')
  const [urgentSubmit, setUrgentSubmit] = useState(false)
  const [quota, setQuota] = useState<QuoteUrgentQuota | null>(null)
  const startOperation = useOperationCenter()
  const notify = useOperationNotify()
  const navigate = useNavigate()
  const location = useLocation()
  const assigneeControllerRef = useRef<AbortController | null>(null)
  const dialogRef = useRef<HTMLElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const canSubmit = actionAllowed(roles, 'submit_review')
  const visibleSubmit = canEdit && canSubmit && ['业务确认', '退回业务'].includes(status)
  const visibleUrgent = canSubmit && status === '报价审核'
  const visibleReview = canEdit && actionAllowed(roles, 'approve') && status === '报价审核'
  const remaining = quota?.remaining ?? 1
  const urgentDisabledReason = remaining <= 0
    ? `今日加急次数已用完${quota ? `（${quota.limit} 次）` : ''}`
    : undefined
  useEffect(() => () => assigneeControllerRef.current?.abort(), [])
  const closeDialog = () => {
    assigneeControllerRef.current?.abort()
    setDialogOpen(false)
  }

  useEffect(() => {
    if (!dialogOpen) return
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeButtonRef.current?.focus()
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null
      if (event.key === 'Escape') {
        if (target?.closest('[role="listbox"], [aria-haspopup="listbox"][aria-expanded="true"]')) return
        event.preventDefault()
        assigneeControllerRef.current?.abort()
        setDialogOpen(false)
        return
      }
      if (event.key !== 'Tab') return
      const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])') ?? [])
      if (!focusable.length) {
        event.preventDefault()
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      const previousFocus = previousFocusRef.current
      if (previousFocus?.isConnected) previousFocus.focus()
      previousFocusRef.current = null
    }
  }, [dialogOpen])

  useEffect(() => {
    if (!visibleSubmit && !visibleUrgent) return
    const controller = new AbortController()
    requestJson<QuoteUrgentQuota>('/api/quote-urgent-quota', { signal: controller.signal })
      .then((next) => {
        if (controller.signal.aborted) return
        setQuota({ limit: next.limit, used: next.used, remaining: next.remaining })
      })
      .catch(() => {
        if (controller.signal.aborted) return
        setQuota(null)
      })
    return () => controller.abort()
  }, [visibleSubmit, visibleUrgent, recordId])

  if (!visibleSubmit && !visibleReview && !visibleUrgent && !error) return null

  const loadAssignees = async (action: WorkflowAction) => {
    assigneeControllerRef.current?.abort()
    const controller = new AbortController()
    assigneeControllerRef.current = controller
    try {
      const result = await requestJson<{ users?: QuoteAssigneeOption[]; defaultUnionId?: string }>(`/api/quote-assignees?recordId=${encodeURIComponent(recordId)}`, { signal: controller.signal })
      if (controller.signal.aborted) return
      setQuoters(result.users ?? [])
      setDefaultUnionId(result.defaultUnionId ?? '')
      if (action === 'submit_review') setTargetUnionId(result.defaultUnionId || result.users?.[0]?.unionId || '')
    } catch (cause) {
      if (controller.signal.aborted) return
      setQuoters([])
      setError(readableApiError(cause, '报价员加载失败，请稍后重试'))
    } finally {
      if (assigneeControllerRef.current === controller) assigneeControllerRef.current = null
    }
  }

  const openDialog = (action: WorkflowAction, asUrgent = false) => {
    assigneeControllerRef.current?.abort()
    setError(null)
    setSelectedAction(action)
    setUrgentSubmit(action === 'submit_review' && asUrgent)
    setReason('')
    setTargetUnionId('')
    setDefaultUnionId('')
    setDialogOpen(true)
    if (action === 'submit_review' || action === 'transfer') {
      void loadAssignees(action)
    }
  }

  const run = async () => {
    const action = selectedAction
    const withUrgent = action === 'submit_review' && urgentSubmit
    const label = action === 'submit_review' ? (withUrgent ? '加急提交' : '提交审核') : action === 'approve' ? '审核通过' : action === 'return' ? '退回报价' : '转交报价'
    const reasonValue = reason.trim()
    const targetValue = targetUnionId
    assigneeControllerRef.current?.abort()
    setDialogOpen(false)
    setReason('')
    setTargetUnionId('')
    startOperation({ label, recordId, recordTitle, stages: [{ id: 'save', label: '保存报价变更' }, { id: 'submit', label }, { id: 'refresh', label: '刷新状态' }], execute: async ({ setStage }) => {
      setStage('save')
      if (beforeAction && !await beforeAction()) throw new Error('详情保存失败，请处理后再提交工作流动作')
      setStage('submit')
      await requestQuoteActionWithReconciliation(recordId, { action, ...(action === 'return' || action === 'transfer' ? { reason: reasonValue } : {}), ...(action === 'submit_review' || action === 'transfer' ? { targetUnionId: targetValue } : {}), ...(withUrgent ? { urgent: true } : {}) })
      if (withUrgent) {
        setQuota((current) => current ? { ...current, used: Math.min(current.limit, current.used + 1), remaining: Math.max(0, current.remaining - 1) } : current)
      }
      const advanced = await advanceToNextWorkflowRecord({
        recordType: 'quote',
        currentRecordId: recordId,
        afterAction: action,
        locationState: location.state,
        navigate,
        notify,
      })
      if (advanced === 'opened') return recordId
      setStage('refresh')
      onCompleted()
      return recordId
    }})
  }

  const runUrgent = () => {
    startOperation({
      label: '加急',
      recordId,
      recordTitle,
      stages: [{ id: 'submit', label: '加急' }, { id: 'refresh', label: '刷新状态' }],
      execute: async ({ setStage }) => {
        setStage('submit')
        await requestQuoteActionWithReconciliation(recordId, { action: 'urgent' })
        setQuota((current) => current ? { ...current, used: Math.min(current.limit, current.used + 1), remaining: Math.max(0, current.remaining - 1) } : current)
        setStage('refresh')
        onCompleted()
        return recordId
      },
    })
  }

  const actionTitle = selectedAction === 'submit_review' ? (urgentSubmit ? '加急提交' : '提交审核') : '处理报价'
  const confirmLabel = selectedAction === 'submit_review' ? (urgentSubmit ? '加急提交' : '提交审核') : selectedAction === 'approve' ? '确认通过' : selectedAction === 'return' ? '确认退回' : '确认转交'
  const confirmDisabled = (selectedAction === 'submit_review' && !targetUnionId) || (selectedAction === 'return' && !reason.trim()) || (selectedAction === 'transfer' && (!targetUnionId || !reason.trim()))
  const triggers = <>
      {!notificationErrors && error && <p className="mr-auto text-xs text-[#a94a36]">{error}</p>}
      {visibleSubmit && <UiSplitButton variant="primary" icon={Send} disabled={!enabled} label="提交审核" menuAriaLabel="加急提交" items={[{ label: '加急提交', disabled: remaining <= 0, onSelect: () => openDialog('submit_review', true) }]} onClick={() => openDialog('submit_review')} />}
      {visibleReview && <UiButton variant="primary" icon={Check} title={enabled ? '打开报价处理' : '预览模式：查看报价处理'} onClick={() => openDialog('approve')}>处理报价</UiButton>}
      {visibleUrgent && <UiButton variant="secondary" icon={Zap} disabled={!enabled || remaining <= 0} title={urgentDisabledReason ?? (enabled ? '加急催促报价员' : '预览模式：查看加急')} onClick={() => void runUrgent()}>加急</UiButton>}
  </>
  return <>
    {compact ? triggers : <div className="flex flex-wrap items-center justify-end gap-2 rounded-lg border border-[#dce5e6] bg-white px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.035)]">{triggers}</div>}
    {dialogOpen && typeof document !== 'undefined' ? createPortal(<div className="ui-overlay fixed inset-0 z-[120] flex items-center justify-center p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) { event.preventDefault(); closeDialog() } }}>
      <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="quote-workflow-title" className="ui-dialog w-full max-w-md overflow-hidden rounded-xl border border-[#dce5e6] bg-white shadow-2xl">
        <header className="flex items-center justify-between border-b border-[#e5ebec] px-5 py-4">
          <div><h2 id="quote-workflow-title" className="text-base font-semibold text-[#2a3c45]">{actionTitle}</h2>{!enabled && <p className="mt-1 text-xs text-[#607078]">当前为模拟身份，仅用于查看可用动作</p>}</div>
          <button ref={closeButtonRef} type="button" aria-label="关闭弹窗" onClick={closeDialog} className="grid size-8 place-items-center rounded-md text-[#607078] hover:bg-[#f3f6f5]"><X size={17} /></button>
        </header>
        <div className="px-5 py-5">
          {visibleReview && <div className="grid grid-cols-3 gap-2" role="group" aria-label="报价处理方式">
            <button type="button" aria-pressed={selectedAction === 'approve'} onClick={() => { setSelectedAction('approve'); setReason(''); setTargetUnionId('') }} className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-md border text-sm font-semibold ${selectedAction === 'approve' ? 'border-[#087f68] bg-[#e9f8f2] text-[#087f68]' : 'border-[#dce5e6] bg-white text-[#61727b] hover:border-[#9bcfc0]'}`}><Check size={15} />通过</button>
            <button type="button" aria-pressed={selectedAction === 'return'} onClick={() => { setSelectedAction('return'); setTargetUnionId('') }} className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-md border text-sm font-semibold ${selectedAction === 'return' ? 'border-warning-border bg-warning-surface text-warning' : 'border-[#dce5e6] bg-white text-[#61727b] hover:border-warning-border'}`}><RotateCcw size={15} />退回</button>
            <button type="button" aria-pressed={selectedAction === 'transfer'} onClick={() => { setSelectedAction('transfer'); setTargetUnionId(''); setReason(''); void loadAssignees('transfer') }} className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-md border text-sm font-semibold ${selectedAction === 'transfer' ? 'border-[#8fbcb0] bg-[#f1faf7] text-[#40525b]' : 'border-[#dce5e6] bg-white text-[#61727b] hover:border-[#9bcfc0]'}`}><ArrowRightLeft size={15} />转交</button>
          </div>}
          {selectedAction === 'submit_review' && <label className="block text-sm text-[#40525b]"><span>接收报价员</span><QuoteAssigneePicker value={targetUnionId} options={quoters} defaultUnionId={defaultUnionId} onChange={setTargetUnionId} triggerAriaLabel="接收报价员" /></label>}
          {selectedAction === 'return' && <label className="mt-4 block text-sm text-[#40525b]"><span>退回备注（必填）</span><textarea autoFocus value={reason} onChange={(event) => setReason(event.target.value)} maxLength={2000} rows={4} placeholder="请输入退回原因，提交后会保存到评论区" className="mt-1.5 w-full resize-y rounded-md border border-[#dce5e6] px-3 py-2 text-sm leading-6 text-[#2a3c45] outline-none focus:border-[#6fb9aa] focus:ring-2 focus:ring-[#d9f3eb]" /></label>}
          {selectedAction === 'transfer' && <>
            <label className="mt-4 block text-sm text-[#40525b]"><span>转交报价员</span><QuoteAssigneePicker value={targetUnionId} options={quoters} defaultUnionId={defaultUnionId} onChange={setTargetUnionId} triggerAriaLabel="转交报价员" /></label>
            <label className="mt-3 block text-sm text-[#40525b]"><span>转交说明（必填）</span><textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={2000} rows={3} placeholder="请输入转交说明，提交后会保存到评论区" className="mt-1.5 w-full resize-y rounded-md border border-[#dce5e6] px-3 py-2 text-sm leading-6 text-[#2a3c45] outline-none focus:border-[#6fb9aa] focus:ring-2 focus:ring-[#d9f3eb]" /></label>
          </>}
          {!notificationErrors && error && <p role="alert" className="mt-3 text-sm text-[#a94a36]">{error}</p>}
        </div>
        <footer className="flex justify-end gap-2 border-t border-[#e5ebec] bg-[#fbfdfc] px-5 py-4">
          <button type="button" onClick={closeDialog} className="h-9 rounded-md border border-[#dce5e6] bg-white px-4 text-sm font-semibold text-[#607078] hover:bg-[#f4f7f6]">取消</button>
          <UiButton type="button" disabled={!enabled || confirmDisabled} onClick={() => void run()} className="px-4" variant={selectedAction === 'return' ? 'warning' : 'primary'} size="md" icon={Check} iconSize={15}>{confirmLabel}</UiButton>
        </footer>
      </section>
    </div>, document.body) : null}
  </>
}
