import { lazy, Suspense, useRef, useState } from 'react'
import { Ban } from 'lucide-react'
import { WorkspaceActionButton as UiButton } from './WorkspaceActionButton'

const ProductionBatchVoidDialog = lazy(() => import('./ProductionBatchVoidDialog'))

export function ProductionBatchVoidButton({ selectedIds, disabled, onRequestOpen, onSaved }: {
  selectedIds: Set<string>; disabled: boolean; onRequestOpen: (run: () => void) => void; onSaved: (archivedIds: string[]) => Promise<unknown>
}) {
  const [ids, setIds] = useState<string[] | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const close = () => {
    setIds(null)
    requestAnimationFrame(() => (root.current?.querySelector<HTMLButtonElement>('button:not(:disabled)') ?? root.current)?.focus())
  }
  return <div ref={root} data-production-batch-void tabIndex={-1} className="outline-none">
    <UiButton icon={Ban} variant="danger" disabled={disabled || !selectedIds.size || selectedIds.size > 100} title={selectedIds.size > 100 ? '一次最多作废100条生产单' : '核对全部已勾选生产单的作废方式'} onClick={() => {
      const snapshot = [...selectedIds]
      onRequestOpen(() => setIds(snapshot))
    }}>批量作废</UiButton>
    {ids && <Suspense fallback={<div role="status" className="fixed bottom-5 right-5 z-50 rounded-control border bg-surface p-4 shadow-panel">正在加载批量作废…</div>}><ProductionBatchVoidDialog ids={ids} onClose={close} onSaved={onSaved} /></Suspense>}
  </div>
}
