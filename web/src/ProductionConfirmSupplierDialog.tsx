import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { PersonBadge, PersonPicker } from './PersonBadge'
import { SupplierPicker } from './SupplierPicker'
import { UiButton } from './UiButton'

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
        <div className="grid gap-x-4 gap-y-3 md:grid-cols-2 xl:grid-cols-[244px_220px_244px]">
          <label className="block text-sm">供应商
            <SupplierPicker options={suppliers} value={supplier} onChange={setSupplier} disabled={busy || !suppliers.length} />
          </label>
          <div className="min-w-0 text-sm"><span className="mb-1 block">采购员</span>
            <div className="mt-1 flex h-9 min-w-0 items-center rounded-control border border-border bg-surface-muted px-3">
              {purchaser ? <PersonBadge person={purchaser} /> : <span className="truncate text-muted">选择供应商后自动带出</span>}
            </div>
          </div>
          <label className="block text-sm">报价员
            <PersonPicker options={quoters} value={quoterUnionId} onChange={setQuoterUnionId} ariaLabel="报价员" emptyLabel="请选择报价员" zIndex={200} />
          </label>
          {allowQuantity && <label className="block text-sm">下单数量
            <input inputMode="numeric" value={orderQuantity} onChange={(event) => setOrderQuantity(event.target.value)} className="mt-1 h-9 w-full rounded-control border border-border px-3" />
          </label>}
        </div>
        <fieldset className="min-w-0 border-0 p-0">
          <legend className="mb-2 text-sm font-medium">工费流程</legend>
          <div role="radiogroup" aria-label="是否需要工费审核" className="flex flex-wrap gap-2">
            {([
              { value: true, label: '需要工费审核' },
              { value: false, label: '跳过，直接合同下单' },
            ] as const).map((option) => (
              <button
                type="button"
                key={String(option.value)}
                role="radio"
                aria-checked={needLaborConfirmation === option.value}
                disabled={busy}
                onClick={() => setNeedLaborConfirmation(option.value)}
                className={`h-9 rounded-control border px-3 ${needLaborConfirmation === option.value ? 'border-brand bg-brand-surface text-brand' : 'border-border'}`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </fieldset>
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        {actionError && <p role="alert" className="rounded-control border border-danger bg-danger-surface px-3 py-2 text-sm text-danger">{actionError}</p>}
        {actionHost !== undefined ? (actionHost ? createPortal(confirmButton, actionHost) : null) : <footer className="flex justify-end gap-2 border-t border-border pt-4">{onCancel && <UiButton disabled={busy} onClick={onCancel}>取消</UiButton>}{confirmButton}</footer>}
    </section>
  )
  if (!onCancel) return form
  return <div className="ui-overlay fixed inset-0 z-[120] grid place-items-center p-4" role="presentation" onClick={(event) => { if (event.target === event.currentTarget && !busy) onCancel() }}><section role="dialog" aria-modal="true" aria-labelledby="production-confirm-supplier-title" className="w-full max-w-md rounded-panel border border-border bg-surface p-5 shadow-panel"><h2 id="production-confirm-supplier-title" className="text-base font-semibold text-ink">确认供应商{count && count > 1 ? `（${count} 条）` : ''}</h2>{form}</section></div>
}
