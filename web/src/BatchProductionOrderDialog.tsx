import { useState, type FormEvent } from 'react'
import { X } from 'lucide-react'
import { UiButton } from './UiButton'
import { ChoiceGroup } from './ProductionOrderChoiceGroup'
import { readableProductionOrderError } from './productionOrderErrors'
import { manualProductionErrorMessages } from '../../shared/manual-production-order-errors'
import type { ProductionOrderInput } from './ProductionOrderDialog'

export type BatchProductionOrderOptions = Pick<ProductionOrderInput, 'orderType' | 'needsCadConfirmation' | 'needsMold'>

export function BatchProductionOrderDialog({ selectedCount, eligibleCount, excludedCount, onClose, onSubmit }: { selectedCount: number; eligibleCount: number; excludedCount: number; onClose: () => void; onSubmit: (order: BatchProductionOrderOptions) => Promise<void> }) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [orderType, setOrderType] = useState<'样品' | '大货' | null>(null)
  const [needsCadConfirmation, setNeedsCadConfirmation] = useState<boolean | null>(null)
  const [needsMold, setNeedsMold] = useState<boolean | null>(null)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (saving) return
    if (!orderType) { setError(manualProductionErrorMessages.production_order_type_required); return }
    if (needsCadConfirmation === null) { setError(manualProductionErrorMessages.production_order_needs_cad_confirmation_required); return }
    if (orderType === '大货' && needsMold === null) { setError(manualProductionErrorMessages.production_order_needs_mold_required); return }
    setError('')
    setSaving(true)
    try {
      await onSubmit({ orderType: [orderType], needsCadConfirmation, needsMold: orderType === '大货' ? needsMold! : false })
    } catch (reason) {
      setError(readableProductionOrderError(reason, '批量创建生产单失败，请稍后重试。'))
    } finally { setSaving(false) }
  }
  return <div className="ui-overlay fixed inset-0 z-50 grid place-items-center p-4">
    <form role="dialog" aria-modal="true" aria-label="确认批量创建生产单" onSubmit={submit} className="ui-dialog flex max-h-[90vh] w-full max-w-md flex-col rounded-xl border border-[#dce5e6] bg-white shadow-xl">
      <header className="flex shrink-0 items-center justify-between border-b border-[#edf1f2] px-5 py-4"><h2 className="text-lg font-semibold text-[#1f3038]">确认批量创建生产单</h2><button type="button" aria-label="关闭" onClick={onClose} disabled={saving} className="grid size-8 place-items-center rounded-md text-[#607078]"><X size={18} /></button></header>
      <div className="min-h-0 space-y-4 overflow-y-auto p-5">
        <p className="text-sm leading-6 text-[#52645c]">已选 {selectedCount} 条报价，其中 <strong className="font-semibold text-[#087f68]">{eligibleCount} 条</strong> 符合创建生产单条件。</p>
        {excludedCount > 0 && <p className="rounded-md border border-[#f1d8a8] bg-[#fffaf0] px-3 py-2 text-sm leading-5 text-[#8a5b13]">已排除 {excludedCount} 条：仅审核通过且当前账号有权限的报价可以创建生产单。</p>}
        <p className="rounded-md border border-[#dce5e6] bg-[#f8fafb] px-3 py-2 text-sm text-[#52645c]">以下选择将应用到本次全部生产单；类型或流程不同的报价请分批创建。创建后由业务员在生产数据工作台指派跟单员。</p>
        <fieldset disabled={saving} className="text-sm text-[#52645c]"><legend>订单类型 <span className="text-danger">*</span></legend><ChoiceGroup ariaLabel="订单类型" value={orderType} options={[{ label: '样品', value: '样品' }, { label: '大货', value: '大货' }]} onChange={(value) => { setOrderType(value); setNeedsMold(null); setError('') }} /></fieldset>
        <fieldset disabled={saving} className="text-sm text-[#52645c]"><legend>是否需要确认 CAD <span className="text-danger">*</span></legend><ChoiceGroup ariaLabel="是否需要确认 CAD" value={needsCadConfirmation} options={[{ label: '需要', value: true }, { label: '不需要', value: false }]} onChange={(value) => { setNeedsCadConfirmation(value); setError('') }} /></fieldset>
        {orderType === '大货' && <fieldset disabled={saving} className="text-sm text-[#52645c]"><legend>是否需要确认模具 <span className="text-danger">*</span></legend><ChoiceGroup ariaLabel="是否需要确认模具" value={needsMold} options={[{ label: '需要', value: true }, { label: '不需要', value: false }]} onChange={(value) => { setNeedsMold(value); setError('') }} /></fieldset>}
        {error && <p role="alert" className="rounded-md bg-[#fff7f5] px-3 py-2 text-sm leading-5 text-[#a94a36]">{error}</p>}
      </div>
      <footer className="flex shrink-0 justify-end gap-2 border-t border-[#edf1f2] px-5 py-4"><button type="button" onClick={onClose} disabled={saving} className="h-10 rounded-md border border-[#dce5e6] px-4 text-sm">取消</button><UiButton type="submit" disabled={saving || eligibleCount === 0} variant="primary" size="lg">{saving ? '创建中' : `确认创建 ${eligibleCount} 条`}</UiButton></footer>
    </form>
  </div>
}
