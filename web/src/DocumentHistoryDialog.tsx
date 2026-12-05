import { useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { documentKindLabels, type DocumentNode } from '../../shared/document-relationships'
import { DocumentHistoryViewSwitch } from './DocumentHistoryViewSwitch'
import { DocumentRelationshipTree } from './DocumentRelationshipTree'
import { QuoteOperationRecords } from './QuoteOperationRecords'
import { UiButton } from './UiButton'
import { useNewQuoteDialogFocus } from './useNewQuoteDialogFocus'

export function DocumentHistoryDialog({ record, historyId, initialRelationships = true, onClose }: {
  record: DocumentNode & { kind: 'quotation' | 'labor' }; historyId: string; initialRelationships?: boolean; onClose: () => void
}) {
  const [relationships, setRelationships] = useState(initialRelationships)
  const dialog = useRef<HTMLElement>(null)
  const title = useId()
  useNewQuoteDialogFocus(dialog, false, onClose)

  return createPortal(<div className="ui-overlay fixed inset-0 z-[120] grid place-items-center p-3 sm:p-5"
    onClick={(event) => { event.stopPropagation(); if (event.target === event.currentTarget) onClose() }} onDoubleClick={(event) => event.stopPropagation()}>
    <section ref={dialog} role="dialog" aria-modal="true" aria-labelledby={title} tabIndex={-1}
      className="flex max-h-[90dvh] w-full max-w-5xl flex-col overflow-hidden rounded-panel border border-border bg-surface shadow-panel outline-none">
      <header className="flex shrink-0 items-start justify-between gap-3 px-4 py-3 sm:px-5">
        <div className="min-w-0"><h2 id={title} className="text-base font-semibold text-ink">{documentKindLabels[record.kind]}历史与关系</h2>
          {record.businessId && <p className="mt-1 break-all text-xs text-muted">{record.businessId}</p>}
        </div>
        <UiButton aria-label="关闭弹窗" onClick={onClose}><X size={16} /></UiButton>
      </header>
      <DocumentHistoryViewSwitch relationships={relationships} onChange={setRelationships} />
      <div className="min-h-0 overflow-y-auto overscroll-contain p-3 sm:p-5">
        {relationships ? <DocumentRelationshipTree record={record} />
          : <QuoteOperationRecords recordId={historyId} endpointBase={record.kind === 'labor' ? '/api/labor-fee-confirmations' : undefined} />}
      </div>
    </section>
  </div>, document.body)
}
