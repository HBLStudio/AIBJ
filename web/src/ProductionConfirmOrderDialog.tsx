import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { PersonPicker } from './PersonBadge'
import { UiButton } from './UiButton'
import { ChoiceGroup } from './ProductionOrderChoiceGroup'
import { manualProductionErrorMessages } from '../../shared/manual-production-order-errors'
import { useProductionWorkflowPreview } from './productionWorkflowPreview'

type Handler = { unionId: string; name: string; avatarUrl?: string | null }
export type ProductionAssignmentFields = { orderType: ReactNode; urgency: ReactNode; quantity: ReactNode; handler: ReactNode; cad: ReactNode; productImages: ReactNode; mold: ReactNode; completed: number; total: number }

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
  renderFields,
}: {
  count: number
  busy: boolean
  actionError?: string | null
  onCancel?: () => void
  onConfirm: (input: { orderType: '样品' | '大货' | '串珠款'; orderQuantity: number; handlerId: string; urgency: '紧急' | '正常交期'; needsCadConfirmation?: boolean; needsProductImages?: boolean; needsMold?: boolean }) => void | Promise<void>
  onSaveDraft?: (input: { orderType: '样品' | '大货' | '串珠款'; orderQuantity: number; urgency: '紧急' | '正常交期'; needsCadConfirmation?: boolean; needsProductImages?: boolean; needsMold?: boolean }) => void | Promise<void>
  actionHost?: HTMLElement | null
  assignmentOnly?: boolean
  deferredWorkflowChoices?: boolean
  initialValues?: { orderType?: string | null; urgency?: string | null; orderQuantity?: string | number | null; handlerId?: string | null; needsCadConfirmation?: boolean; needsProductImages?: boolean; needsMold?: boolean }
  renderFields?: (fields: ProductionAssignmentFields) => ReactNode
}) {
  const [handlers, setHandlers] = useState<Handler[]>([])
  const [handlerId, setHandlerId] = useState(() => initialValues.handlerId ?? '')
  const [orderType, setOrderType] = useState<'' | '样品' | '大货' | '串珠款'>(() => initialValues.orderType === '样品' || initialValues.orderType === '大货' || initialValues.orderType === '串珠款' ? initialValues.orderType : deferredWorkflowChoices ? '' : '样品')
  const [needsCadConfirmation, setNeedsCadConfirmation] = useState<boolean | null>(() => initialValues.needsCadConfirmation ?? (deferredWorkflowChoices ? null : true))
  const [needsProductImages, setNeedsProductImages] = useState<boolean | null>(() => initialValues.needsProductImages ?? (deferredWorkflowChoices ? null : true))
  const [needsMold, setNeedsMold] = useState<boolean | null>(() => initialValues.needsMold ?? (deferredWorkflowChoices ? null : false))
  const [urgency, setUrgency] = useState<'紧急' | '正常交期'>(() => initialValues.urgency === '紧急' ? '紧急' : '正常交期')
  const [orderQuantity, setOrderQuantity] = useState(() => String(initialValues.orderQuantity ?? '1'))
  const [error, setError] = useState('')
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [loadFailed, setLoadFailed] = useState(false)
  useProductionWorkflowPreview(assignmentOnly || orderType === '串珠款' ? null : { orderType: orderType || null, needsCadConfirmation, needsProductImages, needsMold: orderType === '大货' ? needsMold : false })

  useEffect(() => {
    let active = true
    setLoadFailed(false)
    void requestJson<{ users?: Handler[] }>('/api/production-orders/handlers').then((result) => {
      if (!active) return
      setHandlers(result.users ?? [])
      setError('')
    }).catch((cause) => { if (active) { setLoadFailed(true); setError(readableApiError(cause, '跟单员列表加载失败。')) } })
    return () => { active = false }
  }, [loadAttempt])

  const run = (draft: boolean) => {
    if (invalidQuantity) { setError('数量必须是有效的非负数字。'); return }
    if (!draft && !handlers.some((person) => person.unionId === handlerId)) { setError('请选择有效的跟单员。'); return }
    if (!orderType) { setError(manualProductionErrorMessages.production_order_type_required); return }
    if (!assignmentOnly && orderType !== '串珠款') {
      if (needsCadConfirmation === null) { setError(manualProductionErrorMessages.production_order_needs_cad_confirmation_required); return }
      if (needsProductImages === null) { setError(manualProductionErrorMessages.production_order_needs_product_images_required); return }
      if (orderType === '大货' && needsMold === null) { setError(manualProductionErrorMessages.production_order_needs_mold_required); return }
    }
    setError('')
    const input = { orderType, orderQuantity: Number(orderQuantity), handlerId, urgency,
      ...(!assignmentOnly ? { needsCadConfirmation: orderType === '串珠款' ? false : needsCadConfirmation!, needsProductImages: orderType === '串珠款' ? false : needsProductImages!, needsMold: orderType === '大货' ? needsMold! : false } : {}),
    }
    if (draft) void onSaveDraft?.(input)
    else void onConfirm(input)
  }
  const invalidQuantity = orderQuantity.trim() === '' || !Number.isFinite(Number(orderQuantity)) || Number(orderQuantity) < 0
  const confirmButton = (<>{onSaveDraft && !assignmentOnly && <UiButton disabled={busy || invalidQuantity} onClick={() => run(true)}>保存资料，暂不提交</UiButton>}<UiButton
            type="button"
            variant="primary"
            disabled={busy || loadFailed}
            onClick={() => run(false)}
          >
            确认
          </UiButton></>)

  const required = [Boolean(orderType), !invalidQuantity, Boolean(handlerId)]
  if (!assignmentOnly && orderType !== '串珠款') { required.push(needsCadConfirmation !== null, needsProductImages !== null); if (orderType === '大货') required.push(needsMold !== null) }
  const fields: ProductionAssignmentFields = {
    orderType: <fieldset className="min-w-0 text-sm text-[#52645c]"><legend>订单类型 <span className="text-danger">*</span></legend><ChoiceGroup ariaLabel="订单类型" value={orderType || null} options={[{ label: '样品', value: '样品' }, { label: '大货', value: '大货' }, { label: '串珠款', value: '串珠款' }]} onChange={(value) => { setOrderType(value); if (deferredWorkflowChoices || orderType === '串珠款' || value === '串珠款') { setNeedsMold(null); setNeedsCadConfirmation(value === '串珠款' ? false : null); setNeedsProductImages(value === '串珠款' ? false : null) } setError('') }} /></fieldset>,
    urgency: <fieldset className="min-w-0 text-sm text-[#52645c]"><legend>紧急程度</legend><ChoiceGroup ariaLabel="紧急程度" value={urgency} options={[{ label: '紧急', value: '紧急' }, { label: '正常交期', value: '正常交期' }]} onChange={setUrgency} /></fieldset>,
    quantity: <label className="block min-w-0 text-sm text-[#52645c]">下单数量 <span className="text-danger">*</span><input aria-label="下单数量" type="number" min="0" step="any" value={orderQuantity} onChange={(event) => setOrderQuantity(event.target.value)} className="mt-2 h-11 w-full rounded-lg border border-[#cbdad5] bg-white px-3 text-sm text-[#30434a] outline-none focus:border-[#087f68] focus:ring-2 focus:ring-[#087f68]/10" /></label>,
    handler: <div className="min-w-0 text-sm text-[#52645c]"><span className="mb-2 block">跟单员 <span className="text-danger">*</span></span><PersonPicker disabled={busy} options={handlers} value={handlerId} onChange={setHandlerId} ariaLabel="跟单员" emptyLabel="请选择跟单员" zIndex={140} /></div>,
    cad: orderType === '串珠款' ? <p className="min-w-0 rounded-md bg-[#f1faf6] px-3 py-2 text-sm leading-6 text-[#426156]">串珠款无需CAD图和版种流程，跟单填写 SKU 后结束。</p> : <fieldset disabled={busy} className="min-w-0 text-sm text-[#52645c]"><legend>需要确认CAD图 <span className="text-danger">*</span></legend><ChoiceGroup ariaLabel="需要确认CAD图" value={needsCadConfirmation} options={[{ label: '需要', value: true }, { label: '不需要', value: false }]} onChange={(value) => { setNeedsCadConfirmation(value); setError('') }} /></fieldset>,
    productImages: orderType === '串珠款' ? null : <fieldset disabled={busy} className="min-w-0 text-sm text-[#52645c]"><legend>是否需要提供产品影像 <span className="text-danger">*</span></legend><ChoiceGroup ariaLabel="是否需要提供产品影像" value={needsProductImages} options={[{ label: '需要', value: true }, { label: '不需要', value: false }]} onChange={(value) => { setNeedsProductImages(value); setError('') }} /></fieldset>,
    mold: orderType === '大货' ? <fieldset disabled={busy} className="min-w-0 text-sm text-[#52645c]"><legend>需要确认版种 <span className="text-danger">*</span></legend><ChoiceGroup ariaLabel="需要确认版种" value={needsMold} options={[{ label: '需要', value: true }, { label: '不需要', value: false }]} onChange={(value) => { setNeedsMold(value); setError('') }} /></fieldset> : null,
    completed: required.filter(Boolean).length, total: required.length,
  }
  const form = (
      <section aria-label="指派跟单员" className="min-w-0 w-full space-y-4">
        {!renderFields && <div><h3 className="text-sm font-semibold text-ink">指派跟单员{count > 1 ? `（${count} 条）` : ''}</h3></div>}
        <fieldset disabled={busy} className="min-w-0">{renderFields && !assignmentOnly ? renderFields(fields) : <div className="grid gap-3 text-sm md:grid-cols-2">{!assignmentOnly && <>{fields.orderType}{fields.urgency}<div className="grid gap-3 md:col-span-2 md:grid-cols-2">{fields.cad}{fields.productImages}{fields.mold}</div>{fields.quantity}</>}{fields.handler}</div>}</fieldset>
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        {loadFailed && <UiButton disabled={busy} onClick={() => setLoadAttempt((value) => value + 1)}>重试加载跟单员</UiButton>}
        {actionError && <p role="alert" className="rounded-control border border-danger bg-danger-surface px-3 py-2 text-sm text-danger">{actionError}</p>}
        {actionHost !== undefined ? (actionHost ? createPortal(confirmButton, actionHost) : null) : <footer className="flex justify-end gap-2 border-t border-border pt-4">{onCancel && <UiButton disabled={busy} onClick={onCancel}>取消</UiButton>}{confirmButton}</footer>}
      </section>
  )
  if (!onCancel) return form
  return <div className="ui-overlay fixed inset-0 z-[120] grid place-items-center p-4" role="presentation" onClick={(event) => { if (event.target === event.currentTarget && !busy) onCancel() }}><section role="dialog" aria-modal="true" aria-label="指派跟单员" className="w-full max-w-2xl rounded-panel border border-border bg-surface p-5 shadow-panel">{form}</section></div>
}
