import { MessageSquareText } from 'lucide-react'
import { QuoteComments } from './QuoteComments'

export function QuoteCommentPanel({ recordId, canEdit, canMarkQuoterComment, endpointPrefix = '/api/quotes', refreshKey = 0, remark }: { recordId: string; canEdit: boolean; canMarkQuoterComment: boolean; endpointPrefix?: string; refreshKey?: number; remark?: string | null }) {
  return (
    <aside
      aria-label="评论区"
      className="flex h-[min(32rem,60vh)] max-h-full min-h-0 min-w-0 w-full shrink-0 flex-col overflow-hidden rounded-panel border border-[#dce5e6] bg-white xl:h-auto xl:w-[min(22.5rem,32vw)]"
    >
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-[#edf1f2] px-4 text-sm font-semibold text-[#2a3c45]">
        <MessageSquareText size={17} className="text-[#087f68]" />评论区
      </div>
      <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
        <QuoteComments key={recordId} recordId={recordId} canEdit={canEdit} canMarkQuoterComment={canMarkQuoterComment} endpointPrefix={endpointPrefix} refreshKey={refreshKey} remark={remark} />
      </div>
    </aside>
  )
}
