import { useEffect, useId, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { PersonBadge, PersonPicker } from './PersonBadge'
import { SupplierPicker } from './SupplierPicker'
import { UiButton } from './UiButton'
import { ProductionDetailSection } from './ProductionDetailSection'
import { useProductionWorkflowPreview } from './productionWorkflowPreview'
import { ProductionFinalConfirmationFields, type ProductionFinalConfirmationInput } from './ProductionFinalConfirmationFields'

type Person = { unionId: string; name: string; avatarUrl?: string | null }
type SupplierOption = { name: string; purchaserUnionId: string; purchaserName: string; purchaserAvatarUrl: string | null }

export function ProductionConfirmSupplierDialog({
  count,
  busy,
  actionError,
  allowQuantity = false,
  onCancel,
  actionHost,
  onConfirm,
  initialValues,
  finalImages,
  children,
  continueDisabled = false,
}: {
  children?: ReactNode
  continueDisabled?: boolean
  finalImages: ProductionFinalConfirmationInput
  initialValues?: { supplier?: string | null; quoterUnionId?: string | null; needLaborConfirmation?: boolean }
  count?: number
  busy: boolean
  actionError?: string | null
  allowQuantity?: boolean
  onCancel?: () => void
  actionHost?: HTMLElement | null
  onConfirm: (input: { supplier: string; quoterUnionId: string; orderQuantity?: number; needLaborConfirmation: boolean }) => void | Promise<void>
}) {
  const [quoters, setQuoters] = useState<Person[]>([])
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([])
  const [quoterUnionId, setQuoterUnionId] = useState(initialValues?.quoterUnionId ?? '')
  const [supplier, setSupplier] = useState(initialValues?.supplier ?? '')
  const [needLaborConfirmation, setNeedLaborConfirmation] = useState<boolean>(initialValues?.needLaborConfirmation ?? true)
  const [orderQuantity, setOrderQuantity] = useState('')
  const [error, setError] = useState('')
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [loadFailed, setLoadFailed] = useState(false)
  const laborFlowId = useId()
  useProductionWorkflowPreview({ needLaborConfirmation })

  useEffect(() => {
    let active = true
    setLoadFailed(false)
    void Promise.all([
      requestJson<{ users?: Person[] }>('/api/production-workspace/quoters'),
      requestJson<{ suppliers?: SupplierOption[] }>('/api/production-workspace/suppliers'),
    ]).then(([quoterResult, supplierResult]) => {
      if (!active) return
      setQuoters(quoterResult.users ?? [])
      setSuppliers(supplierResult.suppliers ?? [])
      setError('')
    }).catch((cause) => { if (active) { setLoadFailed(true); setError(readableApiError(cause, '供应商或报价员列表加载失败。')) } })
    return () => { active = false }
  }, [loadAttempt])

  const selected = suppliers.find((item) => item.name === supplier) ?? null
  const purchaser = selected
    ? { unionId: selected.purchaserUnionId, name: selected.purchaserName, avatarUrl: selected.purchaserAvatarUrl }
    : null

  const confirmButton = (<UiButton
            type="button"
            variant="primary"
            disabled={busy || loadFailed || continueDisabled}
            onClick={() => {
              if (continueDisabled) return
              if (!selected) { setError('请选择有效的供应商。'); return }
              if (!selected.purchaserUnionId) { setError('该供应商尚未配置采购员，请维护供应商名录后重试。'); return }
              if (!quoters.some((person) => person.unionId === quoterUnionId)) { setError('请选择有效的报价员。'); return }
              const quantity = orderQuantity.trim() ? Number(orderQuantity) : undefined
              if (quantity != null && (!Number.isFinite(quantity) || quantity < 0)) {
                setError('数量必须是有效的非负数字。')
                return
              }
              setError('')
              void onConfirm({ supplier: supplier.trim(), quoterUnionId, orderQuantity: quantity, needLaborConfirmation })
            }}
          >
            确认并继续
          </UiButton>)

  const form = (
    <section aria-label="确认供应商" className="w-full max-w-4xl space-y-4">
      {children}
      <ProductionDetailSection title="订单信息">
        <div className="grid gap-x-4 gap-y-3 md:grid-cols-2 xl:grid-cols-[repeat(3,minmax(0,1fr))]">
          <label className="block min-w-0 text-sm text-[#52645c]">供应商
            <SupplierPicker options={suppliers} value={supplier} onChange={setSupplier} disabled={busy || !suppliers.length} size="detail" />
          </label>
          <div className="min-w-0 text-sm text-[#52645c]"><span className="block">采购员</span>
            <div className="mt-2 flex h-11 min-w-0 items-center rounded-lg border border-[#cbdad5] bg-[#f1faf6] px-3">
              {purchaser ? <PersonBadge person={purchaser} /> : <span className="truncate text-muted">选择供应商后自动带出</span>}
            </div>
          </div>
          <label className="block min-w-0 text-sm text-[#52645c]">报价员
            <div className="mt-2"><PersonPicker options={quoters} value={quoterUnionId} onChange={setQuoterUnionId} ariaLabel="报价员" emptyLabel="请选择报价员" size="detail" zIndex={200} /></div>
          </label>
          {allowQuantity && <label className="block text-sm text-[#52645c]">下单数量
            <input inputMode="numeric" value={orderQuantity} onChange={(event) => setOrderQuantity(event.target.value)} className="mt-2 h-11 w-full rounded-lg border border-[#cbdad5] px-3" />
          </label>}
        </div>
      </ProductionDetailSection>
      <ProductionFinalConfirmationFields {...finalImages} busy={busy} />
      <ProductionDetailSection title="流程与费用">
        <fieldset disabled={busy} className="m-0 min-w-0 border-0 p-0">
          <legend className="mb-3 text-sm font-medium text-[#30434a]">需要工费审核 <span aria-hidden="true" className="text-danger">*</span></legend>
          <div role="radiogroup" aria-label="需要工费审核" aria-required="true" className="grid max-w-2xl grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-3">
            {([
              { value: true, label: '是', description: '工费审核通过后进入合同下单' },
              { value: false, label: '否', description: '跳过本次工费审核，直接进入合同下单' },
            ] as const).map((option) => (
              <label
                key={String(option.value)}
                className={`flex min-w-0 items-start gap-3 rounded-control border p-3.5 text-sm transition-colors focus-within:ring-2 focus-within:ring-brand-surface-hover ${busy ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'} ${needLaborConfirmation === option.value ? 'border-brand bg-brand-surface' : 'border-border bg-surface hover:border-brand/50'}`}
              >
                <input
                  type="radio"
                  name={`${laborFlowId}-choice`}
                  value={String(option.value)}
                  aria-label={option.label}
                  aria-describedby={`${laborFlowId}-${option.value}-description`}
                  checked={needLaborConfirmation === option.value}
                  onChange={() => setNeedLaborConfirmation(option.value)}
                  required
                  className="mt-0.5 size-4 shrink-0 accent-brand"
                />
                <span className="min-w-0 space-y-1">
                  <span className="block font-medium text-ink">{option.label}</span>
                  <span id={`${laborFlowId}-${option.value}-description`} className="block text-xs leading-5 text-muted">{option.description}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      </ProductionDetailSection>
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        {loadFailed && <UiButton disabled={busy} onClick={() => setLoadAttempt((value) => value + 1)}>重试加载供应商与报价员</UiButton>}
        {actionError && <p role="alert" className="rounded-control border border-danger bg-danger-surface px-3 py-2 text-sm text-danger">{actionError}</p>}
        {actionHost !== undefined ? (actionHost ? createPortal(confirmButton, actionHost) : null) : <footer className="flex justify-end gap-2 border-t border-border pt-4">{onCancel && <UiButton disabled={busy} onClick={onCancel}>取消</UiButton>}{confirmButton}</footer>}
    </section>
  )
  if (!onCancel) return form
  return <div className="ui-overlay fixed inset-0 z-[120] grid place-items-center p-4" role="presentation" onClick={(event) => { if (event.target === event.currentTarget && !busy) onCancel() }}><section role="dialog" aria-modal="true" aria-labelledby="production-confirm-supplier-title" className="w-full max-w-md rounded-panel border border-border bg-surface p-5 shadow-panel"><h2 id="production-confirm-supplier-title" className="text-base font-semibold text-ink">确认供应商{count && count > 1 ? `（${count} 条）` : ''}</h2>{form}</section></div>
}
