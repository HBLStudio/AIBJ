import { lazy, Suspense, useRef, useState } from 'react'
import { Send } from 'lucide-react'
import { UiButton } from './UiButton'

const ProductionBatchSubmitDialog = lazy(() => import('./ProductionBatchSubmitDialog'))

export function ProductionBatchSubmitButton({ selectedIds, disabled, onRequestOpen, onSaved }: {
  selectedIds: Set<string>; disabled: boolean; onRequestOpen: (run: () => void) => void; onSaved: () => Promise<unknown>
}) {
  const [ids, setIds] = useState<string[] | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const close = () => {
    setIds(null)
    requestAnimationFrame(() => (root.current?.querySelector<HTMLButtonElement>('button:not(:disabled)') ?? root.current)?.focus())
  }
  return <div ref={root} data-production-batch-submit tabIndex={-1} className="outline-none">
    <UiButton icon={Send} disabled={disabled || !selectedIds.size || selectedIds.size > 100} title={selectedIds.size > 100 ? '一次最多提交 100 条生产单' : '提交全部已勾选生产单的当前环节'} onClick={() => {
      // Toolbar clicks clear row selection afterwards, so capture before saving drafts.
      const snapshot = [...selectedIds]
      onRequestOpen(() => setIds(snapshot))
    }}>批量提交</UiButton>
    {ids && <Suspense fallback={<div role="status" className="fixed bottom-5 right-5 z-50 rounded-control border bg-surface p-4 shadow-panel">正在加载批量提交…</div>}><ProductionBatchSubmitDialog ids={ids} onClose={close} onSaved={onSaved} /></Suspense>}
  </div>
}
