import { ChevronLeft, ChevronRight, MessageSquareText } from 'lucide-react'
import { QuoteComments } from './QuoteComments'
import type { ProductionListRecord } from './productionWorkspaceTypes'

export const PRODUCTION_LIST_COMMENT_WIDTH = 260

type ProductionListCommentDrawerProps = {
  record: ProductionListRecord | null
  canEdit: boolean
  collapsed: boolean
  refreshKey?: number
  onToggleCollapsed: () => void
}

function recordLabel(record: ProductionListRecord) {
  return record.businessId || record.sku || record.id
}

export function ProductionListCommentDrawer({ record, canEdit, collapsed, refreshKey = 0, onToggleCollapsed }: ProductionListCommentDrawerProps) {
  if (collapsed) {
    return (
      <aside aria-label="生产单评论区" className="pointer-events-auto absolute bottom-0 right-0 top-0 z-30 flex w-8 flex-col items-center rounded-l-panel border border-r-0 border-[#dce5e6] bg-white shadow-[-8px_0_24px_rgba(23,53,43,0.12)]">
        <button
          type="button"
          aria-label="展开评论区"
          aria-expanded="false"
          title="展开评论区"
          onClick={onToggleCollapsed}
          className="mt-2 grid size-7 place-items-center rounded-md text-[#087f68] hover:bg-[#eef8f5]"
        >
          <ChevronLeft size={18} />
        </button>
        <MessageSquareText size={17} className="mt-2 text-[#087f68]" aria-hidden="true" />
        <span className="mt-2 [writing-mode:vertical-rl] text-xs font-semibold tracking-wide text-[#607078]">评论区</span>
        {record && <span className="mt-3 max-w-6 truncate text-[10px] text-[#8a989d] [writing-mode:vertical-rl]" title={recordLabel(record)}>{recordLabel(record)}</span>}
      </aside>
    )
  }

  return (
    <aside aria-label="生产单评论区" style={{ width: `min(${PRODUCTION_LIST_COMMENT_WIDTH}px, calc(100vw - 1rem))` }} className="pointer-events-auto absolute bottom-0 right-0 top-0 z-30 flex min-w-0 flex-col overflow-hidden rounded-l-panel border border-r-0 border-[#dce5e6] bg-white shadow-[-12px_0_30px_rgba(23,53,43,0.14)]">
      <header className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-[#edf1f2] px-2.5 text-sm font-semibold text-[#2a3c45]">
        <div className="flex min-w-0 items-center gap-2">
          <MessageSquareText size={17} className="shrink-0 text-[#087f68]" aria-hidden="true" />
          <span className="shrink-0">评论区</span>
          {record && <span className="min-w-0 truncate text-xs font-normal text-[#607078]" title={recordLabel(record)}>· {recordLabel(record)}</span>}
        </div>
        <button type="button" aria-label="收起评论区" aria-expanded="true" title="收起评论区" onClick={onToggleCollapsed} className="grid size-7 shrink-0 place-items-center rounded-md text-[#607078] hover:bg-[#eef8f5] hover:text-[#087f68]"><ChevronRight size={17} /></button>
      </header>
      {record ? (
        <div className="min-h-0 flex-1 overflow-hidden">
          <QuoteComments key={record.id} recordId={record.id} canEdit={canEdit && !record.voided} canMarkQuoterComment={false} endpointPrefix="/api/production-workspace" refreshKey={refreshKey} remark={record.remark} compact />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 items-center justify-center px-6 text-center text-sm text-[#607078]">点击生产单行查看评论</div>
      )}
    </aside>
  )
}
