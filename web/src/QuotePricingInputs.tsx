import { LoadingStatus } from './LoadingStatus'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Info, RotateCcw } from 'lucide-react'
import type { QuoteCalculation } from '../../shared/quote-calculation'
import { requestJson } from './apiClient'
import { runMutationWithReadReconciliation } from './mutationReconcile'
import { readableApiError } from './errorMessages'
import { QuoteLinkField } from './QuoteLinkField'
import { QuoteSilverPriceField } from './QuoteSilverPriceField'
import { canEditQuoteSilverPrice, displayedSemiFinishedWeight, pricingInputClass, SEMI_FINISHED_WEIGHT_HINT } from './quotePricingFields'

type SilverPricePeriod = { id: string; price: string; effective_at: string; ended_at: string | null }
type PricingInputs = {
  semiFinishedWeight: string
  silverPrice: string
  silverPriceSource: 'auto' | 'manual'
  silverPriceFollowsActive?: boolean
  goldPrice: string
  quoteQuantity: string
  links: string[]
  activeSilverPrice: SilverPricePeriod | null
  calculation: QuoteCalculation
  canEdit: boolean
  canEditLinks: boolean
  canEditGoldPrice: boolean
  canEditSilverPrice?: boolean
  showLinks: boolean
  showSemiFinishedWeight: boolean
  showSilverPrice: boolean
  showGoldPrice: boolean
  canManageSilverPrice: boolean
}

function displayError(error: unknown, fallback: string) {
  return readableApiError(error, fallback)
}

type SaveState = { canSave: boolean; saving: boolean; save: () => Promise<boolean>; changeSeq?: number; dirtyLabels?: string[] }
type SyncPricing = { silverPrice: string; silverPriceSource: 'auto' | 'manual'; goldPrice: string; quoteQuantity: string; links: string[] }

export function QuotePricingInputs({ quoteId, refreshKey = 0, isSalesView, previewMaterial, previewStyle, syncPricing, derivedSemiFinishedWeight, onCalculationChange, onCalculationFieldsChange, onSaveStateChange }: { quoteId: string; refreshKey?: number; isSalesView: boolean; previewMaterial?: string; previewStyle?: string; syncPricing?: SyncPricing; derivedSemiFinishedWeight?: string; onCalculationChange: (calculation: QuoteCalculation) => void; onCalculationFieldsChange?: (fields: Record<string, unknown>) => void; onSaveStateChange?: (state: SaveState) => void }) {
  const [data, setData] = useState<PricingInputs | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const savedRef = useRef<PricingInputs | null>(null)
  const loadedQuoteIdRef = useRef<string | null>(null)
  const loadSequenceRef = useRef(0)
  const inputsControllerRef = useRef<AbortController | null>(null)

  const loadInputs = useCallback(async () => {
    const sequence = ++loadSequenceRef.current
    inputsControllerRef.current?.abort()
    const controller = new AbortController()
    inputsControllerRef.current = controller
    if (loadedQuoteIdRef.current !== quoteId) {
      loadedQuoteIdRef.current = quoteId
      savedRef.current = null
      setData(null)
    }
    if (!savedRef.current) setLoading(true)
    try {
      const params = new URLSearchParams()
      if (previewMaterial?.trim()) params.set('previewMaterial', previewMaterial.trim())
      if (previewStyle?.trim()) params.set('previewStyle', previewStyle.trim())
      const payload = await requestJson<PricingInputs>(`/api/quotes/${encodeURIComponent(quoteId)}/pricing-inputs${params.size ? `?${params}` : ''}`, { signal: controller.signal })
      if (controller.signal.aborted) return
      if (sequence !== loadSequenceRef.current) return
      setData(payload)
      savedRef.current = payload
      setError(null)
    } catch (reason) {
      if (controller.signal.aborted) return
      if (sequence !== loadSequenceRef.current) return
      setError(displayError(reason, '加载报价输入失败'))
    } finally {
      if (inputsControllerRef.current === controller) {
        inputsControllerRef.current = null
        if (sequence === loadSequenceRef.current) setLoading(false)
      }
    }
  }, [previewMaterial, previewStyle, quoteId])

  useEffect(() => {
    void loadInputs()
    return () => inputsControllerRef.current?.abort()
  }, [loadInputs, refreshKey])

  useEffect(() => {
    if (!syncPricing) return
    setData((current) => {
      if (!current) return current
      const next = { ...current, ...syncPricing }
      savedRef.current = next
      return next
    })
  }, [syncPricing])

  const save = useCallback(async (patch: Record<string, unknown>) => {
    if (!data?.canEdit) return false
    setSaving(true)
    setError(null)
    try {
      const payload = await runMutationWithReadReconciliation(
        () => requestJson<PricingInputs>(`/api/quotes/${encodeURIComponent(quoteId)}/pricing-inputs`, {
          method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch),
        }),
        () => requestJson<PricingInputs>(`/api/quotes/${encodeURIComponent(quoteId)}/pricing-inputs`),
        (current) => Object.entries(patch).every(([key, value]) => {
          if (key === 'useActiveSilverPrice') return value === true && current.silverPriceSource === 'auto'
          if (key === 'links') return JSON.stringify(current.links) === JSON.stringify(value)
          return String(current[key as keyof PricingInputs]) === String(value)
        }),
      )
      setData(payload)
      savedRef.current = payload
      onCalculationChange(payload.calculation)
      return true
    } catch (reason) {
      setError(displayError(reason, '保存报价输入失败'))
      return false
    } finally {
      setSaving(false)
    }
  }, [data?.canEdit, onCalculationChange, quoteId])

  const canEditSilverPrice = canEditQuoteSilverPrice(isSalesView, data?.canEditSilverPrice, data?.canEdit)

  const pendingPatch = useCallback(() => {
    if (!data || !savedRef.current) return {}
    const saved = savedRef.current
    return {
      ...(canEditSilverPrice && data.silverPriceSource === 'auto' && saved.silverPriceSource !== 'auto' ? { useActiveSilverPrice: true } : canEditSilverPrice && data.silverPrice !== saved.silverPrice ? { silverPrice: data.silverPrice } : {}),
      ...(data.canEditGoldPrice && data.goldPrice !== saved.goldPrice ? { goldPrice: data.goldPrice } : {}),
      ...(data.quoteQuantity !== saved.quoteQuantity ? { quoteQuantity: data.quoteQuantity } : {}),
      ...(data.canEditLinks && JSON.stringify(data.links) !== JSON.stringify(saved.links) ? { links: data.links } : {}),
    }
  }, [canEditSilverPrice, data])

  const savePending = useCallback(async () => {
    const patch = pendingPatch()
    if (!Object.keys(patch).length) return true
    if ('quoteQuantity' in patch && !/^\d*$/.test(String(patch.quoteQuantity))) {
      setError('报价数量必须为整数')
      return false
    }
    return save(patch)
  }, [pendingPatch, save])

  const pricingDirty = Boolean(data?.canEdit && Object.keys(pendingPatch()).length)
  const pricingDirtyLabels = useMemo(() => Object.keys(pendingPatch()).map((key) => ({
    silverPrice: '银价', useActiveSilverPrice: '银价', goldPrice: '足金金价', quoteQuantity: '报价数量', links: '报价链接',
  }[key] ?? key)), [pendingPatch])
  const changeSeqRef = useRef(0)

  useEffect(() => {
    if (!pricingDirty) return
    changeSeqRef.current += 1
  }, [data, pricingDirty])

  useEffect(() => {
    onSaveStateChange?.({ canSave: pricingDirty, saving, save: savePending, changeSeq: changeSeqRef.current, dirtyLabels: pricingDirtyLabels })
  }, [onSaveStateChange, pricingDirty, pricingDirtyLabels, saving, savePending])

  useEffect(() => {
    if (!data) return
    onCalculationFieldsChange?.({
      半成品重量: data.semiFinishedWeight,
      银价: data.silverPrice,
      足金金价: data.goldPrice,
    })
  }, [data, onCalculationFieldsChange])

  useEffect(() => () => {
    inputsControllerRef.current?.abort()
  }, [])

  if (loading && !data) return <div className="text-xs text-[#8a979d]"><LoadingStatus>正在加载报价输入...</LoadingStatus></div>
  if (!data) return <div className="flex items-center gap-2 text-xs text-[#a94a36]"><p>{error ?? '报价输入加载失败'}</p><button type="button" onClick={() => void loadInputs()} title="重试加载报价输入" aria-label="重试加载报价输入" className="inline-grid size-7 place-items-center rounded border border-[#e6aa9c] bg-white hover:bg-[#fff7f5]"><RotateCcw size={13} /></button></div>
  const inputClass = pricingInputClass(data.canEdit)

  return <>
    {(data.showSemiFinishedWeight || data.showSilverPrice || data.showGoldPrice) && <div className="grid gap-3 md:grid-cols-2">
      {data.showSemiFinishedWeight && <label className="block" title={SEMI_FINISHED_WEIGHT_HINT}>
        <span className="mb-1.5 flex items-center gap-1.5 text-sm font-medium text-[#40525b]">半成品重量 <span title={SEMI_FINISHED_WEIGHT_HINT}><Info size={14} aria-label="半成品重量说明" className="text-[#087f68]" /></span></span>
        <input type="number" aria-label="半成品重量" value={displayedSemiFinishedWeight(derivedSemiFinishedWeight, data.semiFinishedWeight)} readOnly title={SEMI_FINISHED_WEIGHT_HINT} className="h-10 w-full cursor-default rounded-md border border-[#dce5e6] bg-[#f8fafb] px-3 text-sm text-[#2a3c45] outline-none" />
      </label>}
      {data.showSilverPrice && <QuoteSilverPriceField
        value={data.silverPrice}
        source={data.silverPriceSource}
        canEdit={canEditSilverPrice}
        canManage={data.canManageSilverPrice && !isSalesView}
        activePrice={data.activeSilverPrice?.price ?? ''}
        followsActivePrice={data.silverPriceFollowsActive}
        inputClass={pricingInputClass(canEditSilverPrice)}
        onChange={(silverPrice, silverPriceSource) => setData({ ...data, silverPrice, silverPriceSource })}
        onActivePriceChange={(price) => setData((current) => current ? { ...current, activeSilverPrice: current.activeSilverPrice ? { ...current.activeSilverPrice, price } : { id: 'active', price, effective_at: '', ended_at: null } } : current)}
      />}
      {data.showGoldPrice && <label className="block">
        <span className="mb-1.5 block text-sm font-medium text-[#40525b]">足金金价</span>
        <input type="number" min="0" step="any" value={data.goldPrice} readOnly={!data.canEditGoldPrice} onChange={(event) => setData({ ...data, goldPrice: event.target.value })} className={data.canEditGoldPrice ? inputClass : 'h-10 w-full cursor-default rounded-md border border-[#dce5e6] bg-[#f8fafb] px-3 text-sm text-[#2a3c45] outline-none'} />
      </label>}
    </div>}
    <div className="grid gap-3 md:grid-cols-2">
      <label className="block">
        <span className="mb-1.5 block text-sm font-medium text-[#40525b]">报价数量</span>
        <input type="number" min="0" step="1" aria-label="报价数量" value={data.quoteQuantity} readOnly={!data.canEdit} onChange={(event) => setData({ ...data, quoteQuantity: event.target.value })} className={inputClass} />
      </label>
      {data.showLinks && !isSalesView && <QuoteLinkField links={data.links} canEdit={data.canEditLinks} inputClass={inputClass} disabled={saving} onChange={(links) => setData({ ...data, links })} />}
    </div>
    {error && <p className="text-xs text-[#a94a36]">{error}</p>}
  </>
}
