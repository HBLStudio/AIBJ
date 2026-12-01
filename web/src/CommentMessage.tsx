import { useEffect, useState, type CSSProperties, type MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { BadgeCheck, Lock, Pencil, RotateCcw, Tag } from 'lucide-react'
import { PersonBadge } from './PersonBadge'
import { formatBeijingDateTime } from './dateTime'
import { bindImageHover, useImagePreview } from './ImagePreview'
import { commentTypeTag } from './commentTypeTags'
import { canMutateCommentContent, commentApprovalTone, commentCardClassName, type QuoteComment } from './commentModel'

function CommentTypeTag({ commentType, sourceKey }: { commentType?: QuoteComment['commentType']; sourceKey?: string | null }) {
  const tag = commentTypeTag(commentType, sourceKey)
  if (!tag) return null
  return <span className={`inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-semibold ${tag.className}`}><Tag size={12} aria-hidden="true" />{tag.label}</span>
}

function renderCommentBody(comment: QuoteComment) {
  const mentionedNames = new Set(comment.mentions.map((mention) => mention.name))
  return comment.body.split(/(@[^\s@]+)/g).map((part, index) => mentionedNames.has(part.slice(1))
    ? <span key={index} className="rounded-[2px] bg-[#eef5ff] px-0.5 text-[#1677ff] underline decoration-[#1677ff]/50 underline-offset-2">{part}</span>
    : part)
}

function menuStyle(x: number, y: number): CSSProperties {
  const width = 132
  const height = 84
  return {
    position: 'fixed',
    left: Math.min(Math.max(8, x), window.innerWidth - width - 8),
    top: Math.min(Math.max(8, y), window.innerHeight - height - 8),
    zIndex: 90,
  }
}

export function CommentMessage({
  comment,
  viewerUnionId,
  canEdit,
  canPrivatize,
  updating,
  onEdit,
  onWithdraw,
  onPrivatize,
}: {
  comment: QuoteComment
  viewerUnionId: string | null
  canEdit: boolean
  canPrivatize: boolean
  updating: boolean
  onEdit: (comment: QuoteComment) => void
  onWithdraw: (comment: QuoteComment) => void
  onPrivatize: (comment: QuoteComment) => void
}) {
  const preview = useImagePreview()
  const isHistoricalLaborNote = comment.sourceKey === 'legacy_labor_quoter_note'
  const canMutate = canMutateCommentContent(comment, viewerUnionId, canEdit)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)

  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenu(null) }
    window.addEventListener('mousedown', close)
    window.addEventListener('scroll', close, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [menu])

  const openMenu = (event: MouseEvent<HTMLElement>) => {
    if (!canMutate) return
    event.preventDefault()
    setMenu({ x: event.clientX, y: event.clientY })
  }

  return (
    <article
      data-comment-id={comment.id}
      data-comment-state={comment.withdrawnAt ? 'withdrawn' : comment.editedAt ? 'edited' : 'normal'}
      onContextMenu={openMenu}
      className={commentCardClassName(comment)}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#8a979d]">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {isHistoricalLaborNote
            ? <span>历史工费单报价员备注</span>
            : <PersonBadge person={{ name: comment.authorName, unionId: comment.authorUnionId, avatarUrl: comment.authorAvatarUrl }} size="xs" />}
          {comment.source === 'quote' && <span className="inline-flex shrink-0 items-center rounded border border-[#d7e0df] bg-[#f4f7f8] px-1.5 py-0.5 text-[11px] font-semibold text-[#5b6f78]">关联报价</span>}
          {comment.approvalLabel && <span className={`inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-semibold ${commentApprovalTone(comment) === 'danger' ? 'border-danger/30 bg-danger-surface text-danger' : commentApprovalTone(comment) === 'warning' ? 'border-warning-border bg-warning-surface text-warning' : 'border-[#9bd1c1] bg-[#edf8f3] text-[#087f68]'}`}><BadgeCheck size={12} aria-hidden="true" />{comment.approvalLabel}</span>}
          <CommentTypeTag commentType={comment.commentType} sourceKey={comment.sourceKey} />
          {comment.withdrawnAt && <span className="inline-flex shrink-0 items-center rounded border border-warning-border bg-warning-surface px-1.5 py-0.5 text-[11px] font-semibold text-warning">已撤回</span>}
          {!comment.withdrawnAt && comment.editedAt && <span className="inline-flex shrink-0 items-center rounded border border-[#ead9a0] bg-[#fff8e8] px-1.5 py-0.5 text-[11px] font-semibold text-[#8a6a1f]">修改于 {formatBeijingDateTime(comment.editedAt)}</span>}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {isHistoricalLaborNote && !comment.createdAt
            ? <span>原填写时间未记录</span>
            : <time>{formatBeijingDateTime(comment.createdAt)}</time>}
          {canPrivatize && <button type="button" aria-label="设为仅自己可见" title="设为仅自己可见" disabled={updating} onClick={() => onPrivatize(comment)} className="grid size-6 place-items-center rounded text-[#8a979d] hover:bg-[#f4f6f7] hover:text-[#5b6f78] disabled:opacity-50"><Lock size={13} /></button>}
        </div>
      </div>
      {comment.withdrawnAt && <p className="mt-1 text-xs text-[#8a650b]">撤回时间：<time dateTime={comment.withdrawnAt}>{formatBeijingDateTime(comment.withdrawnAt)}</time></p>}
      {comment.body && <p data-comment-body className="mt-2 min-w-0 overflow-hidden whitespace-pre-wrap break-all text-sm leading-6 text-[#40525b]">{renderCommentBody(comment)}</p>}
      {comment.attachments.length > 0 && (
        <div className="mt-2 grid grid-cols-3 gap-2">
          {comment.attachments.map((attachment, attachmentIndex) => (
            <button
              key={attachment.id}
              type="button"
              aria-label={`查看${attachment.name}`}
              title="查看图片"
              onClick={() => preview.open(comment.attachments.map((item) => ({ url: item.url, name: item.name })), attachmentIndex)}
              {...bindImageHover(preview, attachment)}
              className="aspect-square cursor-zoom-in overflow-hidden rounded-md border border-[#dce5e6] bg-[#f8fafb] text-left focus:outline-none focus:ring-2 focus:ring-[#79b8a7]"
            >
              <img src={attachment.url} alt={attachment.name} loading="lazy" decoding="async" className="size-full object-cover" />
            </button>
          ))}
        </div>
      )}
      {menu && createPortal(
        <div
          role="menu"
          aria-label="评论操作"
          style={menuStyle(menu.x, menu.y)}
          onMouseDown={(event) => event.stopPropagation()}
          className="ui-menu w-[8.25rem] overflow-hidden rounded-lg border border-[#d7e0df] bg-white p-1 shadow-xl shadow-[#17352b]/10"
        >
          <button type="button" role="menuitem" disabled={updating} onClick={() => { setMenu(null); onEdit(comment) }} className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-[#40525b] hover:bg-[#f2f8f5] disabled:opacity-50">
            <Pencil size={13} aria-hidden="true" />编辑
          </button>
          <button type="button" role="menuitem" disabled={updating} onClick={() => { setMenu(null); onWithdraw(comment) }} className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-warning hover:bg-warning-surface disabled:opacity-50">
            <RotateCcw size={13} aria-hidden="true" />撤回
          </button>
        </div>,
        document.body,
      )}
    </article>
  )
}
