import { useState } from 'react'
import { UiButton } from './UiButton'

export function ProductionChoiceDialog({
  title,
  options,
  reasonFor = [],
  busy,
  onCancel,
  onConfirm,
}: {
  title: string
  options: string[]
  reasonFor?: string[]
  busy: boolean
  onCancel: () => void
  onConfirm: (result: string, reason?: string) => void | Promise<void>
}) {
  const [selected, setSelected] = useState(options[0] ?? '')
  const [reason, setReason] = useState('')
  const needsReason = reasonFor.includes(selected)
  return (
    <div className="ui-overlay fixed inset-0 z-[120] grid place-items-center p-4" role="presentation" onClick={(event) => { if (event.target === event.currentTarget && !busy) onCancel() }}>
      <section role="dialog" aria-modal="true" className="w-full max-w-md rounded-xl border border-[#dce5e6] bg-white p-5 shadow-2xl">
        <h2 className="text-base font-semibold text-[#1f3038]">{title}</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          {options.map((option) => (
            <button key={option} type="button" onClick={() => setSelected(option)} className={`h-9 rounded-md border px-3 text-sm ${selected === option ? 'border-[#087f68] bg-[#ecfdf5] text-[#087f68]' : 'border-[#dce5e6] bg-white'}`}>{option}</button>
          ))}
        </div>
        {needsReason && <textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={3} placeholder="请填写原因" className="mt-3 w-full rounded-md border border-[#dce5e6] px-3 py-2 text-sm" />}
        <footer className="mt-4 flex justify-end gap-2">
          <UiButton type="button" disabled={busy} onClick={onCancel}>取消</UiButton>
          <UiButton type="button" variant="primary" disabled={busy || (needsReason && !reason.trim())} onClick={() => void onConfirm(selected, needsReason ? reason.trim() : undefined)}>提交</UiButton>
        </footer>
      </section>
    </div>
  )
}
