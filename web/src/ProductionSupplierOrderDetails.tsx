import { useEffect, useRef, useState } from 'react'
import { productionSupplierDetailsMissing, productionSupplierDetailsMissingFields } from '../../shared/production-supplier-details'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { ChoiceGroup } from './ProductionOrderChoiceGroup'
import { ProductionProductImagesChoice } from './ProductionProductImagesChoice'
import { ProductionDetailSection } from './ProductionDetailSection'
import { UiButton } from './UiButton'
import type { ProductionDetail } from './productionWorkspaceTypes'
import { productionPayloadBoolean } from '../../shared/production-payload-values'

export function ProductionSupplierOrderDetails({ detail, payload, busy, beforeSave, onRefresh, onBusyChange, onDirtyChange }: {
  detail: ProductionDetail
  payload: Record<string, unknown>
  busy: boolean
  beforeSave: () => Promise<boolean>
  onRefresh: () => Promise<unknown>
  onBusyChange: (busy: boolean) => void
  onDirtyChange: (dirty: boolean) => void
}) {
  const [orderType, setOrderType] = useState<'样品' | '大货' | null>(() => detail.orderType === '样品' || detail.orderType === '大货' ? detail.orderType : null)
  const [quantity, setQuantity] = useState(() => typeof payload.orderQuantity === 'number' || typeof payload.orderQuantity === 'string' ? String(payload.orderQuantity) : '')
  const [needsMold, setNeedsMold] = useState<boolean | null>(() => productionPayloadBoolean(payload, 'needsMold') ?? null)
  const [needsProductImages, setNeedsProductImages] = useState<boolean | null>(() => productionPayloadBoolean(payload, 'needsProductImages') ?? null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const inFlight = useRef(false)
  const initial = useRef({ orderType, quantity, needsMold, needsProductImages }).current
  const dirty = orderType !== initial.orderType || quantity !== initial.quantity || needsMold !== initial.needsMold || needsProductImages !== initial.needsProductImages
  const invalid = productionSupplierDetailsMissing(orderType, { ...payload, orderQuantity: quantity, needsMold, needsProductImages })
  const missingFields = productionSupplierDetailsMissingFields(detail.orderType, payload)
  const imagesRequired = productionPayloadBoolean(payload, 'workflowChoicesDeferred') === true
  const moldRequired = imagesRequired && orderType === '大货'

  useEffect(() => {
    onDirtyChange(dirty)
    return () => onDirtyChange(false)
  }, [dirty, onDirtyChange])

  const save = async () => {
    if (busy || inFlight.current || (!saved && invalid)) return
    inFlight.current = true
    setSaving(true)
    onBusyChange(true)
    setError('')
    let committed = saved
    try {
      if (!committed) {
        if (!await beforeSave()) { setError('原有资料保存失败，请保留当前输入并重试。'); return }
        await requestJson(`/api/production-workspace/${encodeURIComponent(detail.id)}/assignment-draft`, {
          method: 'PATCH', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ inline: true, orderType, orderQuantity: Number(quantity), ...(moldRequired ? { needsMold } : {}), ...(imagesRequired ? { needsProductImages } : {}) }),
        })
        committed = true
        setSaved(true)
      }
      await onRefresh()
    } catch (cause) {
      setError(committed ? '订单资料已保存，但读取最新资料失败，请重试刷新。' : readableApiError(cause, '订单资料保存失败，请重试。'))
    } finally {
      inFlight.current = false
      setSaving(false)
      onBusyChange(false)
    }
  }

  return <ProductionDetailSection title="补齐订单资料">
    <p className="mb-3 text-sm leading-6 text-muted">待补齐：{missingFields.join('、')}。保存后可继续确认供应商。</p>
      <fieldset disabled={busy || saving || saved} className="grid min-w-0 gap-4 md:grid-cols-2">
        <div className="min-w-0 text-sm text-ink"><span>订单类型 <span aria-hidden="true" className="text-danger">*</span></span>
          <ChoiceGroup ariaLabel="订单类型" value={orderType} options={[{ label: '样品', value: '样品' }, { label: '大货', value: '大货' }]} onChange={setOrderType} />
        </div>
        <label className="min-w-0 text-sm text-ink">下单数量 <span aria-hidden="true" className="text-danger">*</span>
          <input aria-label="下单数量" aria-required="true" type="number" min="0" step="any" value={quantity} onChange={(event) => setQuantity(event.target.value)} className="mt-2 h-11 w-full min-w-0 rounded-lg border border-border bg-white px-3 text-sm text-ink" />
        </label>
        {imagesRequired ? <ProductionProductImagesChoice value={needsProductImages} busy={busy || saving || saved} onChange={setNeedsProductImages} /> : <div className="text-sm text-muted">是否需要提供产品影像 <span className="block text-ink">{needsProductImages === true ? '需要' : needsProductImages === false ? '不需要' : '未记录（沿用原流程）'}</span></div>}
        {moldRequired && <div className="min-w-0 text-sm text-ink md:col-span-2"><span>需要确认版种 <span aria-hidden="true" className="text-danger">*</span></span>
          <ChoiceGroup ariaLabel="需要确认版种" value={needsMold} options={[{ label: '需要', value: true }, { label: '不需要', value: false }]} onChange={setNeedsMold} />
        </div>}
        {orderType === '大货' && !moldRequired && <div className="text-sm text-muted">需要确认版种 <span className="block text-ink">{needsMold === true ? '需要' : needsMold === false ? '不需要' : '未记录'}</span></div>}
      </fieldset>
      {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <UiButton disabled={busy || saving || (!saved && invalid)} onClick={() => { void save() }}>{saving ? '正在保存订单资料…' : saved ? '重试刷新订单资料' : error ? '重试保存订单资料' : '保存订单资料'}</UiButton>
        <span className="text-xs leading-5 text-muted">数量可以为 0；保存后仍在供应商确认步骤。</span>
      </div>
  </ProductionDetailSection>
}
