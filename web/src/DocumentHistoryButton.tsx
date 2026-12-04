import { lazy, Suspense, useState } from 'react'
import { History } from 'lucide-react'
import type { DocumentNode } from '../../shared/document-relationships'

const HistoryDialog = lazy(() => import('./DocumentHistoryDialog').then((module) => ({ default: module.DocumentHistoryDialog })))
const ContractHistoryDialog = lazy(() => import('./ContractHistoryDialog').then((module) => ({ default: module.ContractHistoryDialog })))

export function DocumentHistoryButton({ record, historyId, touch = false }: {
  record: DocumentNode & { kind: 'quotation' | 'labor' | 'contract' }; historyId: string; touch?: boolean
}) {
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" aria-label={`历史与单据关系${record.businessId ? ` ${record.businessId}` : ''}`} title="历史与单据关系"
      onClick={(event) => { event.stopPropagation(); setOpen(true) }} onDoubleClick={(event) => event.stopPropagation()}
      className={`grid shrink-0 place-items-center rounded-control text-muted hover:bg-brand-surface hover:text-brand focus-visible:outline-2 focus-visible:outline-brand ${touch ? 'size-11' : 'size-8'}`}>
      <History size={16} aria-hidden="true" />
    </button>
    {open && <Suspense fallback={<span role="status" className="sr-only">正在加载弹窗…</span>}>
      {record.kind === 'contract'
        ? <ContractHistoryDialog record={record} recordId={historyId} recordLabel={record.businessId ?? ''} onClose={() => setOpen(false)} />
        : <HistoryDialog record={{ ...record, kind: record.kind }} historyId={historyId} onClose={() => setOpen(false)} />}
    </Suspense>}
  </>
}
