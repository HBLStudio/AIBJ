import { useDetailErrorNotification } from './DetailErrorNotifications'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Plus, RotateCcw, Settings2, X } from 'lucide-react'
import { requestJson, requestJsonWithIdempotency } from './apiClient'
import { readableApiError } from './errorMessages'
import { formatBeijingDateTime } from './dateTime'
import { displayedSilverPrice, shouldFollowActiveSilverPrice } from './quotePricingFields'
import { UiButton } from './UiButton'

type SilverPricePeriod = { id: string; price: string; effective_at: string; ended_at: string | null; created_by_name?: string | null }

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
    setManagerError(null)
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
      setManagerError(readableApiError(reason, '加载银价失败'))
    } finally {
      if (periodsControllerRef.current === controller) periodsControllerRef.current = null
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
      <span className="mb-1.5 flex items-center gap-2 text-sm font-medium text-[#40525b]">银价 {source === 'auto' && <span className="text-xs font-normal text-[#087f68]">自动</span>}</span>
      <div className="flex gap-1.5">
        <input type="number" min="0" step="any" aria-label="银价" value={displayValue} readOnly={!canEdit} onChange={(event) => onChange(event.target.value, 'manual')} className={inputClass} />
        {canManage && <button type="button" aria-label="管理银价" title="管理银价" onClick={openManager} className="grid size-10 shrink-0 place-items-center rounded-md border border-[#b9d8cf] text-[#087f68] hover:bg-[#eef8f5]"><Settings2 size={16} /></button>}
        {canEdit && source === 'manual' && <button type="button" aria-label="恢复自动银价" title="恢复自动银价" disabled={saving} onClick={() => onChange(resolvedActive, 'auto')} className="grid size-10 shrink-0 place-items-center rounded-md border border-[#dce5e6] text-[#607078] hover:bg-[#f4f7f6]"><RotateCcw size={15} /></button>}
      </div>
    </label>
    {managerOpen && createPortal(<div className="ui-overlay fixed inset-0 z-[100] flex items-center justify-center p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) closeManager() }}>
      <section role="dialog" aria-modal="true" aria-labelledby="silver-price-manager-title" className="ui-dialog flex max-h-[calc(100vh-32px)] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-[#dce5e6] bg-white shadow-2xl">
        <header className="flex items-center justify-between border-b border-[#e5ebec] px-5 py-4"><h2 id="silver-price-manager-title" className="text-base font-semibold text-[#1f3038]">银价管理</h2><button type="button" aria-label="关闭银价管理" title="关闭" disabled={saving} onClick={closeManager} className="grid size-8 place-items-center rounded-md text-[#607078] hover:bg-[#f3f6f5]"><X size={17} /></button></header>
        <div className="min-h-0 space-y-4 overflow-y-auto p-5">
          <div className="rounded-lg border border-[#e5ebec] bg-[#fbfdfc] p-3.5">
            <div className="flex items-end gap-3">
              <label className="block min-w-0 flex-1"><span className="mb-1.5 block text-xs font-medium text-[#52645c]">银价（元/g）</span><input type="number" min="0" step="any" value={periodDraft.price} onChange={(event) => setPeriodDraft({ price: event.target.value })} placeholder="请输入银价" className={inputClass} /></label>
              <UiButton type="button" disabled={saving} onClick={() => void savePeriod()} className="shrink-0 shadow-sm" variant="primary" size="lg"><Plus size={15} />确认生效</UiButton>
            </div>
            {!notificationErrors && managerError && <p role="alert" className="mt-2.5 rounded-md border border-[#f4c8be] bg-[#fff7f5] px-3 py-2 text-xs text-[#a94a36]">{managerError}</p>}
            <p className="mt-2.5 text-xs text-muted">确认后立即生效，直到下一次银价更新。</p>
          </div>
          <div className="max-h-72 overflow-y-auto rounded-md border border-[#e5ebec]"><table className="w-full text-left text-sm"><thead className="sticky top-0 bg-[#f8fafb] text-xs text-[#607078]"><tr><th scope="col" className="px-3 py-2 font-medium">银价</th><th scope="col" className="px-3 py-2 font-medium">生效时间</th><th scope="col" className="px-3 py-2 font-medium">结束时间</th><th scope="col" className="px-3 py-2 font-medium">修改人</th></tr></thead><tbody>{periods.map((period) => <tr key={period.id} className="border-t border-[#edf1f2]"><td className="px-3 py-2 text-[#2a3c45]">{period.price}</td><td className="px-3 py-2 text-[#40525b]">{formatBeijingDateTime(period.effective_at)}</td><td className="px-3 py-2 text-[#40525b]">{period.ended_at ? formatBeijingDateTime(period.ended_at) : '当前生效'}</td><td className="px-3 py-2 text-[#40525b]">{period.created_by_name?.trim() || ''}</td></tr>)}{!periods.length && <tr><td colSpan={4} className="px-3 py-8 text-center text-sm text-muted">暂无银价记录</td></tr>}</tbody></table></div>
        </div>
      </section>
    </div>, document.body)}
  </>
}
