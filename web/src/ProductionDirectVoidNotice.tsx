import { UiButton } from './UiButton'

export function ProductionDirectVoidNotice({ requirements, busy, onCancel, onSubmit }: {
  requirements: string | null | undefined; busy: boolean; onCancel: () => void; onSubmit: () => void
}) {
  return <div className="space-y-5">
    <section aria-label="业务生产要求" className="min-w-0 space-y-2">
      <h3 className="text-xs font-medium text-muted">业务生产要求</h3>
      <p className="max-h-28 overflow-y-auto whitespace-pre-wrap rounded-control border border-border bg-surface-muted px-3.5 py-3 text-sm leading-6 text-ink [overflow-wrap:anywhere]">{requirements || '未填写'}</p>
    </section>
    <div role="note" className="rounded-control border border-danger-border bg-danger-surface px-4 py-3.5 text-sm leading-6">
      <p className="font-semibold text-danger">作废后将从列表移除</p>
      <p className="mt-1 text-text">确认后将直接作废并删除此生产单。</p>
      <p className="mt-1 text-xs text-muted">无需填写原因，无需跟单员同意。</p>
    </div>
    <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-between gap-3 border-t border-border bg-surface px-4 py-4 sm:-mx-5 sm:px-5">
      <span className="text-xs text-muted">提交后将从当前列表移除</span>
      <div className="ml-auto flex gap-2">
        <UiButton disabled={busy} onClick={onCancel}>取消</UiButton>
        <UiButton disabled={busy} variant="danger" onClick={onSubmit}>确认作废</UiButton>
      </div>
    </div>
  </div>
}
