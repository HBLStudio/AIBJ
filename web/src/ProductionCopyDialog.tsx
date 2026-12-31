import { useEffect, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { requestJson } from './apiClient'
import { canCopyProduction, productionCopyRow } from './productionCopy'
import type { ProductionDetail } from './productionWorkspaceTypes'
import type { GridRow } from './productionOrderGridModel'
import { ProductionOrderGridDialog } from './ProductionOrderGridDialog'
import { LoadingStatus } from './LoadingStatus'
import { UiButton } from './UiButton'
import { useNewQuoteDialogFocus } from './useNewQuoteDialogFocus'
import { GRID_MAX_ROWS } from './productionOrderGridModel'

export function ProductionCopyDialog({ id, ids, roles, unionId, onClose, onCreated }: ({ id: string; ids?: never } | { id?: never; ids: string[] }) & { roles: string[]; unionId?: string | null; onClose: () => void; onCreated: (id: string) => void }) {
  const recordIds = useMemo(() => ids ?? (id ? [id] : []), [id, ids])
  const [rows, setRows] = useState<GridRow[]>()
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    const controller = new AbortController()
    setError('')
    void (async () => {
      if (recordIds.length > GRID_MAX_ROWS) throw new Error('超过一次可复制的生产单数量。')
      const copiedRows: GridRow[] = []
      for (const id of recordIds) {
        if (!active) return
        const detail = await requestJson<ProductionDetail>('/api/production-workspace/' + encodeURIComponent(id), { signal: controller.signal })
        if (!canCopyProduction(detail, roles, unionId)) throw new Error('生产单权限已变化，请核对每条记录的归属。')
        copiedRows.push(await productionCopyRow(detail, controller.signal))
      }
      if (active) setRows(copiedRows)
    })().catch(() => { if (active) setError('无法复制已勾选生产单，请检查每条记录的权限及附件后重试。') })
    return () => { active = false; controller.abort() }
  }, [recordIds, roles, unionId, attempt])
  if (rows) return <ProductionOrderGridDialog initialRows={rows} onClose={onClose} onCreated={onCreated} />
  return <ProductionCopyPreparation error={error} onRetry={() => setAttempt((value) => value + 1)} onClose={onClose} />
}

function ProductionCopyPreparation({ error, onRetry, onClose }: { error: string; onRetry: () => void; onClose: () => void }) {
  const dialogRef = useRef<HTMLElement>(null)
  useNewQuoteDialogFocus(dialogRef, false, onClose)
  return <div className="ui-overlay fixed inset-0 z-40 grid place-items-center p-4">
    <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="production-copy-title" tabIndex={-1}
      className="ui-dialog w-full max-w-md overflow-hidden rounded-panel border border-border bg-surface shadow-panel">
      <header className="flex items-center justify-between border-b border-border px-5 py-4">
        <h2 id="production-copy-title" className="text-lg font-semibold text-ink-strong">复制生产单</h2>
        <button type="button" aria-label="关闭弹窗" onClick={onClose} className="grid size-9 shrink-0 place-items-center rounded-md text-muted hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"><X size={18} /></button>
      </header>
      <div className="p-5 text-sm">
        {error ? <p role="alert" className="rounded-md border border-danger-border bg-danger-surface p-3 text-danger">{error}</p>
          : <LoadingStatus>正在复制生产单及附件…</LoadingStatus>}
      </div>
      <footer className="flex justify-end gap-2 border-t border-border px-5 py-4">
        {error && <UiButton onClick={() => {
          dialogRef.current?.querySelector<HTMLButtonElement>('button[aria-label="关闭弹窗"]')?.focus()
          onRetry()
        }}>重试</UiButton>}
        <UiButton onClick={onClose}>取消</UiButton>
      </footer>
    </section>
  </div>
}
