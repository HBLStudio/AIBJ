import { useState } from 'react'
import { UiButton } from './UiButton'

export function ProductionChoiceDialog({
  title,
  options,
  reasonFor = [],
  quantityFor = [],
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  title: string
  options: string[]
  reasonFor?: string[]
  quantityFor?: string[]
  busy: boolean
  error?: string | null
  onCancel: () => void
  onConfirm: (result: string, reason?: string, quantity?: number) => void | Promise<void>
}) {
  const [selected, setSelected] = useState(options[0] ?? '')
  const [reason, setReason] = useState('')
  const [quantity, setQuantity] = useState('')
  const needsReason = reasonFor.includes(selected)
  const needsQuantity = quantityFor.includes(selected)
  const parsedQuantity = quantity.trim() ? Number(quantity) : NaN
  const quantityInvalid = needsQuantity && (!Number.isFinite(parsedQuantity) || parsedQuantity <= 0)
  return (
    <div className="ui-overlay fixed inset-0 z-[120] grid place-items-center p-4" role="presentation" onClick={(event) => { if (event.target === event.currentTarget && !busy) onCancel() }}>
      <section role="dialog" aria-modal="true" className="w-full max-w-md rounded-panel border border-border bg-surface p-5 shadow-panel">
        <h2 className="text-base font-semibold text-ink">{title}</h2>
        {error && <p role="alert" className="mt-3 rounded-md border border-danger bg-danger-surface px-3 py-2 text-sm text-danger">{error}</p>}
        <div className="mt-3 flex flex-wrap gap-2">
          {options.map((option) => (
            <button key={option} type="button" onClick={() => setSelected(option)} className={`h-9 rounded-control border px-3 text-sm ${selected === option ? 'border-brand bg-brand-surface text-brand' : 'border-border bg-surface'}`}>{option}</button>
          ))}
        </div>
        {needsReason && <textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={3} placeholder="请填写原因" className="mt-3 w-full rounded-control border border-border px-3 py-2 text-sm" />}
        {needsQuantity && <label className="mt-3 block text-sm">大货数量<input type="number" min="0.01" step="any" required value={quantity} onChange={(event) => setQuantity(event.target.value)} className="mt-1 h-9 w-full rounded-control border border-border px-3" /></label>}
        <footer className="mt-4 flex justify-end gap-2">
          <UiButton type="button" disabled={busy} onClick={onCancel}>取消</UiButton>
          <UiButton type="button" variant="primary" disabled={busy || (needsReason && !reason.trim()) || quantityInvalid} onClick={() => void onConfirm(selected, needsReason ? reason.trim() : undefined, needsQuantity ? parsedQuantity : undefined)}>提交</UiButton>
        </footer>
      </section>
    </div>
  )
}
