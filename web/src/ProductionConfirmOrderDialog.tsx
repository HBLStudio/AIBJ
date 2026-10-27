import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { PersonPicker } from './PersonBadge'
import { UiButton } from './UiButton'
import { ChoiceGroup } from './ProductionOrderChoiceGroup'
import { manualProductionErrorMessages } from '../../shared/manual-production-order-errors'

type Handler = { unionId: string; name: string; avatarUrl?: string | null }

export function ProductionConfirmOrderDialog({
  count,
  busy,
  actionError,
  onCancel,
  onConfirm,
  onSaveDraft,
  actionHost,
  assignmentOnly = false,
  deferredWorkflowChoices = false,
  initialValues = {},
  supplementaryFields,
}: {
  count: number
  busy: boolean
  actionError?: string | null
  onCancel?: () => void
  onConfirm: (input: { orderType: '样品' | '大货'; orderQuantity: number; handlerId: string; urgency: '紧急' | '正常交期'; needsCadConfirmation?: boolean; needsMold?: boolean }) => void | Promise<void>
  onSaveDraft?: (input: { orderType: '样品' | '大货'; orderQuantity: number; urgency: '紧急' | '正常交期'; needsCadConfirmation?: boolean; needsMold?: boolean }) => void | Promise<void>
  actionHost?: HTMLElement | null
  assignmentOnly?: boolean
  deferredWorkflowChoices?: boolean
  initialValues?: { orderType?: string | null; urgency?: string | null; orderQuantity?: string | number | null; handlerId?: string | null }
  supplementaryFields?: ReactNode
}) {
  const [handlers, setHandlers] = useState<Handler[]>([])
  const [handlerId, setHandlerId] = useState(() => initialValues.handlerId ?? '')
  const [orderType, setOrderType] = useState<'' | '样品' | '大货'>(() => initialValues.orderType === '样品' || initialValues.orderType === '大货' ? initialValues.orderType : deferredWorkflowChoices ? '' : '样品')
  const [needsCadConfirmation, setNeedsCadConfirmation] = useState<boolean | null>(null)
  const [needsMold, setNeedsMold] = useState<boolean | null>(null)
  const [urgency, setUrgency] = useState<'紧急' | '正常交期'>(() => initialValues.urgency === '紧急' ? '紧急' : '正常交期')
  const [orderQuantity, setOrderQuantity] = useState(() => String(initialValues.orderQuantity ?? '1'))
  const [error, setError] = useState('')

  useEffect(() => {
    void requestJson<{ users?: Handler[] }>('/api/production-orders/handlers').then((result) => {
      setHandlers(result.users ?? [])
    }).catch((cause) => setError(readableApiError(cause, '跟单员列表加载失败。')))
  }, [])

  const run = (draft: boolean) => {
    if (!orderType) { setError(manualProductionErrorMessages.production_order_type_required); return }
    if (deferredWorkflowChoices && !assignmentOnly) {
      if (needsCadConfirmation === null) { setError(manualProductionErrorMessages.production_order_needs_cad_confirmation_required); return }
      if (orderType === '大货' && needsMold === null) { setError(manualProductionErrorMessages.production_order_needs_mold_required); return }
    }
    setError('')
    const input = { orderType, orderQuantity: Number(orderQuantity), handlerId, urgency,
      ...(deferredWorkflowChoices && !assignmentOnly ? { needsCadConfirmation: needsCadConfirmation!, needsMold: orderType === '大货' ? needsMold! : false } : {}),
    }
    if (draft) void onSaveDraft?.(input)
    else void onConfirm(input)
  }
  const invalidQuantity = orderQuantity.trim() === '' || !Number.isFinite(Number(orderQuantity)) || Number(orderQuantity) < 0
  const confirmButton = (<>{onSaveDraft && !assignmentOnly && <UiButton disabled={busy || invalidQuantity} onClick={() => run(true)}>保存资料，暂不提交</UiButton>}<UiButton
            type="button"
            variant="primary"
            disabled={busy || !handlerId || invalidQuantity}
            onClick={() => run(false)}
          >
            确认
          </UiButton></>)

  const form = (
      <section aria-label="指派跟单员" className="w-full space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-ink">指派跟单员{count > 1 ? `（${count} 条）` : ''}</h3>
          <p className="mt-1 text-sm text-muted">{assignmentOnly ? '指定后续负责的跟单员，当前流程状态保持不变。' : '提交后生产单才会进入跟单处理。'}</p>
        </div>
        <div className="grid gap-3 text-sm md:grid-cols-2 xl:grid-cols-4">
          {!assignmentOnly && <><label className="block">订单类型
            <select value={orderType} onChange={(event) => { setOrderType(event.target.value as '' | '样品' | '大货'); setNeedsMold(null); setError('') }} className="mt-1 h-9 w-full rounded-control border border-border px-2">
              {deferredWorkflowChoices && <option value="">请选择</option>}
              <option value="样品">样品</option>
              <option value="大货">大货</option>
            </select>
          </label>
          <label className="block">紧急程度
            <select value={urgency} onChange={(event) => setUrgency(event.target.value as '紧急' | '正常交期')} className="mt-1 h-9 w-full rounded-control border border-border px-2">
              <option value="正常交期">正常交期</option>
              <option value="紧急">紧急</option>
            </select>
          </label>
          <label className="block">下单数量<input value={orderQuantity} onChange={(event) => setOrderQuantity(event.target.value)} className="mt-1 h-9 w-full rounded-control border border-border px-3" /></label></>}
          <div>
            <span className="mb-1 block">跟单员</span>
            <PersonPicker options={handlers} value={handlerId} onChange={setHandlerId} ariaLabel="跟单员" emptyLabel="请选择跟单员" zIndex={onCancel ? 140 : 80} />
          </div>
          {!assignmentOnly && deferredWorkflowChoices && <><fieldset disabled={busy} className="md:col-span-2"><legend>是否需要确认 CAD <span className="text-danger">*</span></legend><ChoiceGroup ariaLabel="是否需要确认 CAD" value={needsCadConfirmation} options={[{ label: '需要', value: true }, { label: '不需要', value: false }]} onChange={(value) => { setNeedsCadConfirmation(value); setError('') }} /></fieldset>
          {orderType === '大货' && <fieldset disabled={busy} className="md:col-span-2"><legend>是否需要确认模具 <span className="text-danger">*</span></legend><ChoiceGroup ariaLabel="是否需要确认模具" value={needsMold} options={[{ label: '需要', value: true }, { label: '不需要', value: false }]} onChange={(value) => { setNeedsMold(value); setError('') }} /></fieldset>}</>}
          {error && <p role="alert" className="text-danger">{error}</p>}
          {actionError && <p role="alert" className="rounded-control border border-danger bg-danger-surface px-3 py-2 text-danger">{actionError}</p>}
        </div>
        {!assignmentOnly && supplementaryFields}
        {actionHost !== undefined ? (actionHost ? createPortal(confirmButton, actionHost) : null) : <footer className="flex justify-end gap-2 border-t border-border pt-4">{onCancel && <UiButton disabled={busy} onClick={onCancel}>取消</UiButton>}{confirmButton}</footer>}
      </section>
  )
  if (!onCancel) return form
  return <div className="ui-overlay fixed inset-0 z-[120] grid place-items-center p-4" role="presentation" onClick={(event) => { if (event.target === event.currentTarget && !busy) onCancel() }}><section role="dialog" aria-modal="true" aria-label="指派跟单员" className="w-full max-w-2xl rounded-panel border border-border bg-surface p-5 shadow-panel">{form}</section></div>
}
