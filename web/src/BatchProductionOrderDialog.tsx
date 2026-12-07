import { useState, type FormEvent } from 'react'
import { X } from 'lucide-react'
import { UiButton } from './UiButton'
import { readableProductionOrderError } from './productionOrderErrors'

export function BatchProductionOrderDialog({ selectedCount, eligibleCount, excludedCount, onClose, onSubmit }: { selectedCount: number; eligibleCount: number; excludedCount: number; onClose: () => void; onSubmit: () => Promise<void> }) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (saving) return
    setError('')
    setSaving(true)
    try {
      await onSubmit()
    } catch (reason) {
      setError(readableProductionOrderError(reason, '批量创建生产单失败，请稍后重试。'))
    } finally { setSaving(false) }
  }
  return <div className="ui-overlay fixed inset-0 z-50 grid place-items-center p-4">
    <form role="dialog" aria-modal="true" aria-label="确认批量创建生产单" onSubmit={submit} className="ui-dialog flex max-h-[90vh] w-full max-w-md flex-col rounded-xl border border-border bg-white shadow-xl">
      <header className="flex shrink-0 items-center justify-between border-b border-border-subtle px-5 py-4"><h2 className="text-lg font-semibold text-ink-strong">确认批量创建生产单</h2><button type="button" aria-label="关闭" onClick={onClose} disabled={saving} className="grid size-8 place-items-center rounded-md text-muted"><X size={18} /></button></header>
      <div className="min-h-0 space-y-4 overflow-y-auto p-5">
        <p className="text-sm leading-6 text-text">已选 {selectedCount} 条报价，其中 <strong className="font-semibold text-brand">{eligibleCount} 条</strong> 符合创建生产单条件。</p>
        {excludedCount > 0 && <p className="rounded-md border border-warning-border bg-warning-surface px-3 py-2 text-sm leading-5 text-[#8a5b13]">已排除 {excludedCount} 条：仅审核通过且当前账号有权限的报价可以创建生产单。</p>}
        {error && <p role="alert" className="rounded-md bg-danger-surface px-3 py-2 text-sm leading-5 text-danger">{error}</p>}
      </div>
      <footer className="flex shrink-0 justify-end gap-2 border-t border-border-subtle px-5 py-4"><button type="button" onClick={onClose} disabled={saving} className="h-10 rounded-md border border-border px-4 text-sm">取消</button><UiButton type="submit" disabled={saving || eligibleCount === 0} variant="primary" size="lg">{saving ? '创建中' : `确认创建 ${eligibleCount} 条`}</UiButton></footer>
    </form>
  </div>
}
