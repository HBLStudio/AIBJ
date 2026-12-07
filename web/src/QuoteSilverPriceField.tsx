import { useDetailErrorNotification } from './DetailErrorNotifications'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Plus, RotateCcw, Settings2, X } from 'lucide-react'
import { requestJson, requestJsonWithIdempotency } from './apiClient'
import { readableApiError } from './errorMessages'
import { displayedSilverPrice, shouldFollowActiveSilverPrice } from './quotePricingFields'
import { UiButton } from './UiButton'
import { SilverPriceHistory, type SilverPricePeriod } from './SilverPriceHistory'

export function QuoteSilverPriceField({
  value,
  source,
  canEdit,
  canManage,
  activePrice = '',
  followsActivePrice,
  inputClass,
  onChange,
  onActivePriceChange,
}: {
  value: string
  source: 'auto' | 'manual'
  canEdit: boolean
  canManage: boolean
  activePrice?: string
  followsActivePrice?: boolean
  inputClass: string
  onChange: (value: string, source: 'auto' | 'manual') => void
  onActivePriceChange?: (price: string) => void
}) {
  const [managerOpen, setManagerOpen] = useState(false)
  const [managerError, setManagerError] = useState<string | null>(null)
  const notificationErrors = useDetailErrorNotification(managerError, '银价操作失败')
  const [periods, setPeriods] = useState<SilverPricePeriod[]>([])
  const [periodsLoading, setPeriodsLoading] = useState(false)
  const [periodsError, setPeriodsError] = useState<string | null>(null)
  useDetailErrorNotification(periodsError, '银价历史加载失败')
  const [periodDraft, setPeriodDraft] = useState({ price: '' })
  const [saving, setSaving] = useState(false)
  const [resolvedActive, setResolvedActive] = useState(activePrice)
  const periodsControllerRef = useRef<AbortController | null>(null)
  const followsActive = shouldFollowActiveSilverPrice(followsActivePrice, source)
  const valueRef = useRef(value)
  const sourceRef = useRef(source)
  const followsActiveRef = useRef(followsActive)
  const onChangeRef = useRef(onChange)
  valueRef.current = value
  sourceRef.current = source
  followsActiveRef.current = followsActive
  onChangeRef.current = onChange

  useEffect(() => { setResolvedActive(activePrice) }, [activePrice])

  useEffect(() => {
    if (activePrice || !canManage) return
    const controller = new AbortController()
    requestJson<{ active?: { price?: string } }>('/api/silver-prices', { signal: controller.signal })
      .then((payload) => {
        if (controller.signal.aborted) return
        const price = payload.active?.price?.trim() ?? ''
        if (!price) return
        setResolvedActive(price)
        if (!valueRef.current && followsActiveRef.current) onChangeRef.current(price, 'auto')
      })
      .catch(() => undefined)
    return () => controller.abort()
  }, [activePrice, canManage])

  const loadPeriods = async () => {
    setPeriodsError(null)
    setPeriodsLoading(true)
    periodsControllerRef.current?.abort()
    const controller = new AbortController()
    periodsControllerRef.current = controller
    try {
      const payload = await requestJson<{ periods?: SilverPricePeriod[]; active?: { price?: string } }>('/api/silver-prices', { signal: controller.signal })
      if (controller.signal.aborted) return
      setPeriods(payload.periods ?? [])
      const price = payload.active?.price?.trim() ?? ''
      if (price) {
        setResolvedActive(price)
        onActivePriceChange?.(price)
      }
    } catch (reason) {
      if (controller.signal.aborted) return
      setPeriodsError(readableApiError(reason, '加载银价历史失败'))
    } finally {
      if (periodsControllerRef.current === controller) {
        periodsControllerRef.current = null
        if (!controller.signal.aborted) setPeriodsLoading(false)
      }
    }
  }

  useEffect(() => () => periodsControllerRef.current?.abort(), [])

  const closeManager = () => {
    if (saving) return
    periodsControllerRef.current?.abort()
    setManagerOpen(false)
  }

  const openManager = () => {
    setManagerOpen(true)
    setManagerError(null)
    setPeriodDraft({ price: '' })
    void loadPeriods()
  }

  const savePeriod = async () => {
    if (!periodDraft.price) {
      setManagerError('请填写银价')
      return
    }
    setSaving(true)
    setManagerError(null)
    try {
      await requestJsonWithIdempotency('/api/silver-prices', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'Idempotency-Key': globalThis.crypto.randomUUID() },
        body: JSON.stringify(periodDraft),
      })
      const nextPrice = periodDraft.price
      setPeriodDraft({ price: '' })
      setResolvedActive(nextPrice)
      onActivePriceChange?.(nextPrice)
      if (followsActive) onChange(nextPrice, 'auto')
      await loadPeriods()
    } catch (reason) {
      setManagerError(readableApiError(reason, '保存银价失败'))
    } finally {
      setSaving(false)
    }
  }

  const displayValue = displayedSilverPrice(value, source, resolvedActive, followsActivePrice)

  return <>
    <label className="block">
      <span className="mb-1.5 flex items-center gap-2 text-sm font-medium text-text">银价 {source === 'auto' && <span className="text-xs font-normal text-brand">自动</span>}</span>
      <div className="flex gap-1.5">
        <input type="number" min="0" step="any" aria-label="银价" value={displayValue} readOnly={!canEdit} onChange={(event) => onChange(event.target.value, 'manual')} className={inputClass} />
        {canManage && <button type="button" aria-label="管理银价" title="管理银价" onClick={openManager} className="grid size-10 shrink-0 place-items-center rounded-md border border-border-strong text-brand hover:bg-brand-surface"><Settings2 size={16} /></button>}
        {canEdit && source === 'manual' && <button type="button" aria-label="恢复自动银价" title="恢复自动银价" disabled={saving} onClick={() => onChange(resolvedActive, 'auto')} className="grid size-10 shrink-0 place-items-center rounded-md border border-border text-muted hover:bg-surface-muted"><RotateCcw size={15} /></button>}
      </div>
    </label>
    {managerOpen && createPortal(<div className="ui-overlay fixed inset-0 z-[100] flex items-center justify-center p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) closeManager() }}>
      <section role="dialog" aria-modal="true" aria-labelledby="silver-price-manager-title" className="ui-dialog flex max-h-[calc(100vh-32px)] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-border bg-white shadow-2xl">
        <header className="flex items-center justify-between border-b border-border-subtle px-5 py-4"><h2 id="silver-price-manager-title" className="text-base font-semibold text-ink-strong">银价管理</h2><button type="button" aria-label="关闭银价管理" title="关闭" disabled={saving} onClick={closeManager} className="grid size-8 place-items-center rounded-md text-muted hover:bg-surface-muted"><X size={17} /></button></header>
        <div className="min-h-0 space-y-4 overflow-y-auto p-5">
          <div className="rounded-lg border border-border-subtle bg-surface-muted p-3.5">
            <div className="flex items-end gap-3">
              <label className="block min-w-0 flex-1"><span className="mb-1.5 block text-xs font-medium text-text">银价（元/g）</span><input type="number" min="0" step="any" value={periodDraft.price} onChange={(event) => setPeriodDraft({ price: event.target.value })} placeholder="请输入银价" className={inputClass} /></label>
              <UiButton type="button" disabled={saving} onClick={() => void savePeriod()} className="shrink-0 shadow-sm" variant="primary" size="lg"><Plus size={15} />确认生效</UiButton>
            </div>
            {!notificationErrors && managerError && <p role="alert" className="mt-2.5 rounded-md border border-danger-border bg-danger-surface px-3 py-2 text-xs text-danger">{managerError}</p>}
            <p className="mt-2.5 text-xs text-muted">确认后立即生效，直到下一次银价更新。</p>
          </div>
          <SilverPriceHistory periods={periods} loading={periodsLoading} error={periodsError} notificationErrors={notificationErrors}
            disabled={saving} onRetry={() => void loadPeriods()} />
        </div>
      </section>
    </div>, document.body)}
  </>
}
