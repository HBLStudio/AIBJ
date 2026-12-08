export type CommentAttachment = { id: string; name: string; contentType: string | null; url: string }
export type Mention = { unionId: string; name: string }
export type QuoteComment = {
  id: string
  authorName: string
  authorUnionId?: string | null
  authorAvatarUrl?: string | null
  body: string
  commentType?: 'general' | 'quoter_note' | 'supplier_note' | 'private' | 'business_note' | 'follower_note'
  sourceKey?: string | null
  source?: 'labor' | 'quote'
  approvalAction?: 'submit_review' | 'withdraw_review' | 'withdraw_approval' | 'approve' | 'return' | 'transfer' | 'return_to_follower' | 'update_labor' | 'increase_labor' | 'confirm_cad' | `confirm_cad:${string}` | 'void' | 'void:direct' | 'confirm_void' | 'confirm_sample' | `confirm_sample:${string}` | 'confirm_remake' | null
  approvalLabel?: string | null
  createdAt: string
  withdrawnAt?: string | null
  editedAt?: string | null
  attachments: CommentAttachment[]
  mentions: Mention[]
}

export type CommentApprovalTone = 'success' | 'warning' | 'danger'

export function isSystemNotification(comment: QuoteComment) {
  return comment.sourceKey?.startsWith('notification:') ?? false
}

export function commentApprovalTone(comment: Pick<QuoteComment, 'approvalAction' | 'approvalLabel'>): CommentApprovalTone {
  const label = comment.approvalLabel ?? ''
  if (/确认作废|直接作废|确认退货|拒绝/.test(label)) return 'danger'
  if (/退回|重新做|重画|申请作废/.test(label)) return 'warning'
  return 'success'
}

export function canPrivatizeComment(comment: QuoteComment, viewerUnionId: string | null, canEdit: boolean) {
  return Boolean(
    canEdit
    && viewerUnionId
    && comment.authorUnionId === viewerUnionId
    && comment.commentType !== 'private'
    && comment.commentType !== 'business_note'
    && comment.commentType !== 'follower_note'
    && !comment.sourceKey,
  )
}

export function canMutateCommentContent(comment: QuoteComment, viewerUnionId: string | null, canEdit: boolean) {
  return Boolean(
    canEdit
    && viewerUnionId
    && comment.authorUnionId === viewerUnionId
    && !comment.approvalAction
    && comment.commentType !== 'business_note'
    && comment.commentType !== 'follower_note'
    && (!comment.sourceKey || (comment.sourceKey.startsWith('quote_sync:')
      && (comment.commentType === 'quoter_note' || comment.commentType === 'private'))),
  )
}

export function commentCardClassName(comment: QuoteComment) {
  if (comment.withdrawnAt) return 'min-w-0 shrink-0 overflow-hidden rounded-md border border-danger-border bg-danger-surface px-3 py-3'
  if (comment.editedAt) return 'min-w-0 shrink-0 overflow-hidden rounded-md border border-[#ead9a0] bg-[#fffdf5] px-3 py-3'
  return 'min-w-0 shrink-0 overflow-hidden rounded-md border border-border-subtle bg-white px-3 py-3'
}

export function fillCommentEditor(editor: HTMLElement, body: string, mentions: Mention[]) {
  editor.innerHTML = ''
  const names = new Set(mentions.map((item) => item.name))
  const byName = new Map(mentions.map((item) => [item.name, item]))
  const lines = body.split('\n')
  lines.forEach((line, lineIndex) => {
    line.split(/(@[^\s@]+)/g).forEach((part) => {
      const name = part.startsWith('@') ? part.slice(1) : ''
      const mention = name && names.has(name) ? byName.get(name) : null
      if (mention) {
        const chip = document.createElement('span')
        chip.dataset.mentionId = mention.unionId
        chip.dataset.mentionName = mention.name
        chip.contentEditable = 'false'
        chip.className = 'rounded-[2px] bg-[#eef5ff] px-0.5 text-[#1677ff] underline decoration-[#1677ff]/50 underline-offset-2'
        chip.textContent = `@${mention.name}`
        editor.appendChild(chip)
      } else if (part) {
        editor.appendChild(document.createTextNode(part))
      }
    })
    if (lineIndex < lines.length - 1) editor.appendChild(document.createElement('br'))
  })
}
