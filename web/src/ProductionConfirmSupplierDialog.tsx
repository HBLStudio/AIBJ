import { useEffect, useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { PersonBadge, PersonPicker } from './PersonBadge'
import { SupplierPicker } from './SupplierPicker'
import { UiButton } from './UiButton'
import { useProductionWorkflowPreview } from './productionWorkflowPreview'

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
}: {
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
  const [quoterUnionId, setQuoterUnionId] = useState('')
  const [supplier, setSupplier] = useState('')
  const [needLaborConfirmation, setNeedLaborConfirmation] = useState<boolean | null>(null)
  const [orderQuantity, setOrderQuantity] = useState('')
  const [error, setError] = useState('')
  const laborFlowId = useId()
  useProductionWorkflowPreview({ needLaborConfirmation })

  useEffect(() => {
    void Promise.all([
      requestJson<{ users?: Person[] }>('/api/production-workspace/quoters'),
      requestJson<{ suppliers?: SupplierOption[] }>('/api/production-workspace/suppliers'),
    ]).then(([quoterResult, supplierResult]) => {
      setQuoters(quoterResult.users ?? [])
      setSuppliers(supplierResult.suppliers ?? [])
    }).catch((cause) => setError(readableApiError(cause, '供应商或报价员列表加载失败。')))
  }, [])

  const selected = suppliers.find((item) => item.name === supplier) ?? null
  const purchaser = selected
    ? { unionId: selected.purchaserUnionId, name: selected.purchaserName, avatarUrl: selected.purchaserAvatarUrl }
    : null

  const confirmButton = (<UiButton
            type="button"
            variant="primary"
            disabled={busy || !supplier.trim() || !quoterUnionId || needLaborConfirmation == null}
            onClick={() => {
              if (needLaborConfirmation == null) {
                setError('请选择是否需要工费审核。')
                return
              }
              const quantity = orderQuantity.trim() ? Number(orderQuantity) : undefined
              if (quantity != null && (!Number.isFinite(quantity) || quantity < 0)) {
                setError('数量必须是有效的非负数字。')
                return
              }
              void onConfirm({ supplier: supplier.trim(), quoterUnionId, orderQuantity: quantity, needLaborConfirmation })
            }}
          >
            确认并继续
          </UiButton>)

  const form = (
    <section aria-label="确认供应商" className="w-full max-w-4xl space-y-4">
      <div className="grid gap-x-4 gap-y-3 md:grid-cols-2 xl:grid-cols-[repeat(3,minmax(0,1fr))]">
          <label className="block min-w-0 text-sm">供应商
            <SupplierPicker options={suppliers} value={supplier} onChange={setSupplier} disabled={busy || !suppliers.length} />
          </label>
          <div className="min-w-0 text-sm"><span className="mb-1 block">采购员</span>
            <div className="mt-1 flex h-9 min-w-0 items-center rounded-control border border-border bg-surface-muted px-3">
              {purchaser ? <PersonBadge person={purchaser} /> : <span className="truncate text-muted">选择供应商后自动带出</span>}
            </div>
          </div>
          <label className="block min-w-0 text-sm">报价员
            <div className="mt-1">
              <PersonPicker options={quoters} value={quoterUnionId} onChange={setQuoterUnionId} ariaLabel="报价员" emptyLabel="请选择报价员" zIndex={200} />
            </div>
          </label>
          {allowQuantity && <label className="block text-sm">下单数量
            <input inputMode="numeric" value={orderQuantity} onChange={(event) => setOrderQuantity(event.target.value)} className="mt-1 h-9 w-full rounded-control border border-border px-3" />
          </label>}
        </div>
        <fieldset disabled={busy} className="m-0 min-w-0 border-0 p-0 pb-5">
          <legend className="mb-2 text-sm font-medium">工费流程 <span aria-hidden="true" className="text-danger">*</span></legend>
          <div role="radiogroup" aria-label="是否需要工费审核" aria-required="true" aria-describedby={`${laborFlowId}-hint ${laborFlowId}-rule`} className="grid max-w-2xl grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-3">
            {([
              { value: true, label: '需要工费审核', description: '审核通过后进入合同下单' },
              { value: false, label: '直接合同下单', description: '跳过本次工费审核' },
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
          <p id={`${laborFlowId}-hint`} aria-live="polite" className={`mt-2 text-xs leading-5 ${needLaborConfirmation == null ? 'text-muted' : 'text-brand'}`}>
            {needLaborConfirmation == null ? '请选择后续处理方式' : needLaborConfirmation ? '下一步：工费审核 → 合同下单' : '下一步：合同下单（跳过工费审核）'}
          </p>
          <p id={`${laborFlowId}-rule`} className="mt-2 text-xs leading-5 text-muted">仅 K 金或供应商名称包含「易发配件」时，可跳过工费审核。</p>
        </fieldset>
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        {actionError && <p role="alert" className="rounded-control border border-danger bg-danger-surface px-3 py-2 text-sm text-danger">{actionError}</p>}
        {actionHost !== undefined ? (actionHost ? createPortal(confirmButton, actionHost) : null) : <footer className="flex justify-end gap-2 border-t border-border pt-4">{onCancel && <UiButton disabled={busy} onClick={onCancel}>取消</UiButton>}{confirmButton}</footer>}
    </section>
  )
  if (!onCancel) return form
  return <div className="ui-overlay fixed inset-0 z-[120] grid place-items-center p-4" role="presentation" onClick={(event) => { if (event.target === event.currentTarget && !busy) onCancel() }}><section role="dialog" aria-modal="true" aria-labelledby="production-confirm-supplier-title" className="w-full max-w-md rounded-panel border border-border bg-surface p-5 shadow-panel"><h2 id="production-confirm-supplier-title" className="text-base font-semibold text-ink">确认供应商{count && count > 1 ? `（${count} 条）` : ''}</h2>{form}</section></div>
}
