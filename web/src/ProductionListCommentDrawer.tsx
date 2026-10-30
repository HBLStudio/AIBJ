import { ChevronRight, MessageSquareText } from 'lucide-react'
import { useLayoutEffect, useState, type RefObject } from 'react'
import { QuoteComments } from './QuoteComments'
import type { ProductionListRecord } from './productionWorkspaceTypes'

export const PRODUCTION_LIST_COMMENT_WIDTH = 260

type ProductionListCommentDrawerProps = {
  anchorRef: RefObject<HTMLElement | null>
  record: ProductionListRecord | null
  canEdit: boolean
  refreshKey?: number
  onToggleCollapsed: () => void
}

function recordLabel(record: ProductionListRecord) {
  return record.businessId || record.sku || record.id
}

export function ProductionListCommentDrawer({ anchorRef, record, canEdit, refreshKey = 0, onToggleCollapsed }: ProductionListCommentDrawerProps) {
  const [top, setTop] = useState(80)
  useLayoutEffect(() => {
    const anchor = anchorRef.current
    if (!anchor) return
    const header = document.querySelector<HTMLElement>('[data-app-header-bar]')
    const update = () => setTop(Math.max(anchor.getBoundingClientRect().top, (header?.getBoundingClientRect().bottom ?? 0) + 12))
    update()
    const observer = new ResizeObserver(update)
    observer.observe(anchor)
    if (header) observer.observe(header)
    const shell = anchor.closest('[data-app-page-shell]')
    if (shell) observer.observe(shell)
    const page = anchor.closest('.ui-page')
    page?.addEventListener('animationend', update)
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, { passive: true })
    return () => {
      observer.disconnect()
      page?.removeEventListener('animationend', update)
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update)
    }
  }, [anchorRef])
  return (
    <div style={{ top }} className="pointer-events-none fixed inset-x-3 bottom-3 z-20 xl:inset-x-4">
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
    </div>
  )
}
