import { useId, useState, type ReactNode } from 'react'
import { Bell, MessageSquareText } from 'lucide-react'
import { CommentMessage } from './CommentMessage'
import { LoadingStatus } from './LoadingStatus'
import { canPrivatizeComment, isSystemNotification, type QuoteComment } from './commentModel'

type Props = {
  comments: QuoteComment[]
  viewerUnionId: string | null
  canEdit: boolean
  updatingCommentId: string | null
  onEdit: (comment: QuoteComment) => void
  onWithdraw: (comment: QuoteComment) => void
  onPrivatize: (comment: QuoteComment) => void
  loading: boolean
  loadFailed: boolean
  feedback: ReactNode
  remark?: string | null
  compact: boolean
  children: ReactNode
}

const tabs = [
  { value: 'comments', label: '评论', icon: MessageSquareText },
  { value: 'notifications', label: '系统通知', icon: Bell },
] as const

export function CommentFeed({ comments, viewerUnionId, canEdit, updatingCommentId, onEdit, onWithdraw, onPrivatize, loading, loadFailed, feedback, remark, compact, children }: Props) {
  const [activeTab, setActiveTab] = useState<(typeof tabs)[number]['value']>('comments')
  const id = useId()
  const showComments = activeTab === 'comments'
  const visibleComments = comments.filter((comment) => isSystemNotification(comment) !== showComments)
  const visibleRemark = showComments ? remark?.trim() : undefined
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-white">
      <div role="tablist" aria-label="评论与系统通知" className={`flex shrink-0 border-b border-[#edf1f2] ${compact ? 'h-10 px-2' : 'h-12 px-3'}`}>
        {tabs.map(({ value, label, icon: Icon }, index) => (
          <button key={value} type="button" role="tab" id={`${id}-${value}`} aria-selected={activeTab === value} aria-controls={`${id}-panel`} tabIndex={activeTab === value ? 0 : -1}
            onClick={() => setActiveTab(value)}
            onKeyDown={(event) => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
              event.preventDefault()
              const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
              setActiveTab(tabs[nextIndex].value)
              event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIndex]?.focus()
            }}
            className={`inline-flex min-w-0 items-center justify-center gap-1.5 border-b-2 px-3 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus ${activeTab === value ? 'border-[#087f68] text-[#087f68]' : 'border-transparent text-[#607078] hover:text-[#087f68]'}`}
          ><Icon size={16} className="shrink-0" aria-hidden="true" /><span className="whitespace-nowrap">{label}</span></button>
        ))}
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${activeTab}`} className="flex min-h-0 flex-1 flex-col">
        <div className={`min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden bg-[#fbfcfc] ${compact ? 'p-2' : 'p-4'}`}>
          <div className={`flex flex-col ${compact ? 'gap-2' : 'gap-3'}`}>
            {visibleRemark && <section aria-label="生产单业务备注" className={`rounded-md border border-[#ead9a0] bg-[#fffaf0] ${compact ? 'px-2 py-2' : 'px-3 py-3'}`}>
              <h3 className="text-xs font-semibold text-[#80651f]">生产单业务备注</h3>
              <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-[#5d5130]">{visibleRemark}</p>
            </section>}
            {loading && <p className={`${compact ? 'py-5' : 'py-8'} text-center text-sm text-[#607078]`}><LoadingStatus>{showComments ? '正在加载评论...' : '正在加载系统通知...'}</LoadingStatus></p>}
            {!loading && !visibleComments.length && !visibleRemark && !loadFailed && <div className={`rounded-md border border-dashed border-[#dce5e6] bg-[#f8fafb] ${compact ? 'px-3 py-5' : 'px-4 py-8'} text-center text-sm text-[#607078]`}>{showComments ? '暂无评论' : '暂无系统通知'}</div>}
            {visibleComments.map((comment) => <CommentMessage key={comment.id} comment={comment} viewerUnionId={viewerUnionId} canEdit={canEdit} canPrivatize={canPrivatizeComment(comment, viewerUnionId, canEdit)} updating={updatingCommentId === comment.id} onEdit={onEdit} onWithdraw={onWithdraw} onPrivatize={onPrivatize} />)}
            {(showComments || loadFailed) && feedback}
          </div>
        </div>
        <div hidden={!showComments} className="shrink-0">{children}</div>
      </div>
    </div>
  )
}
