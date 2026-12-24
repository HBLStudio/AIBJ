import { UiButton } from './UiButton'

export function ProductionDirectVoidNotice({ busy, onCancel, onSubmit }: {
  busy: boolean; onCancel: () => void; onSubmit: () => void
}) {
  return <div className="space-y-5">
    <div role="note" className="rounded-control border border-danger-border bg-danger-surface px-4 py-3.5 text-sm leading-6">
      <p className="font-semibold text-danger">确认后，本生产单将在「已作废」视图保留。</p>
    </div>
    <div className="sticky bottom-0 z-10 -mx-4 flex justify-end gap-3 border-t border-border bg-surface px-4 py-4 sm:-mx-5 sm:px-5">
      <div className="ml-auto flex gap-2">
        <UiButton disabled={busy} onClick={onCancel}>取消</UiButton>
        <UiButton disabled={busy} variant="danger" onClick={onSubmit}>确认作废</UiButton>
      </div>
    </div>
  </div>
}
