import { useState } from 'react'
import { QuoteSyncCandidatesModal, laborSyncCandidateColumnLabels, laborSyncCandidateFilterFields } from './QuoteSyncCandidatesModal'

export type QuoteSyncSourceType = 'quote' | 'labor'

export function QuoteSyncSourceModal(props: {
  scope?: string
  quoteId: string
  onSelect: (recordId: string, sourceType: QuoteSyncSourceType) => Promise<void>
  onClose: () => void
  title?: string
  description?: string
  excludedRecordIds?: string[]
}) {
  const [sourceType, setSourceType] = useState<QuoteSyncSourceType>('quote')
  const labor = sourceType === 'labor'
  return <QuoteSyncCandidatesModal {...props} key={sourceType}
    candidatesPath={labor ? `/api/quotes/${encodeURIComponent(props.quoteId)}/sync-candidates?sourceType=labor` : undefined}
    description={labor ? '可选择全部报价员、所有状态的工费审核记录。同步倒模重量、适用明细（含倒模费）、报价员备注和有权查看的私密备注；明细未独立保存时来自关联报价，目标按当前价格重新计算。同步后请点击保存。' : props.description}
    filterFields={labor ? laborSyncCandidateFilterFields : undefined}
    columnLabels={labor ? laborSyncCandidateColumnLabels : undefined}
    emptyText={labor ? '没有匹配的工费审核记录' : undefined}
    onSelect={(recordId) => props.onSelect(recordId, sourceType)}
    sourceControls={(busy) => <div className="mb-3 flex gap-2" role="group" aria-label="同步来源">
      {(['quote', 'labor'] as const).map((type) => <button key={type} type="button" disabled={busy} aria-pressed={sourceType === type} onClick={() => setSourceType(type)} className={`rounded-md border px-3 py-2 text-sm disabled:opacity-50 ${sourceType === type ? 'border-[#087f68] bg-[#eef8f5] text-[#087f68]' : 'border-[#dce5e6] text-[#607078]'}`}>{type === 'quote' ? '珠宝报价' : '工费审核'}</button>)}
    </div>}
  />
}
