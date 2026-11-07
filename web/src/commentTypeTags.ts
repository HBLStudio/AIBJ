export type CommentTypeTag = { label: string; className: string }
export type ComposerCommentType = 'general' | 'quoter_note' | 'supplier_note' | 'private'
export type ComposerCommentTypeOption = { value: ComposerCommentType; label: string }

export function commentTypeTag(commentType?: string | null, sourceKey?: string | null): CommentTypeTag | null {
  const type = commentType || sourceKey
  if (type === 'quoter_note') return { label: '报价员备注', className: 'border-[#c9b7e9] bg-[#f6f1ff] text-[#6844a3]' }
  if (type === 'supplier_note') return { label: '供应商备注', className: 'border-[#8ec9b6] bg-[#eef8f3] text-[#1f6f5a]' }
  if (type === 'private') return { label: '私密评论', className: 'border-[#c5ced1] bg-[#f4f6f7] text-[#5b6f78]' }
  if (type === 'business_note') return { label: '生产单业务备注', className: 'border-[#9bb8d9] bg-[#eef4fb] text-[#2f5f8a]' }
  if (type === 'follower_note') return { label: '工费单跟单备注', className: 'border-[#e0c48a] bg-[#fbf6ea] text-[#8a6420]' }
  return null
}

export function composerCommentTypeOptions(canMarkQuoterComment: boolean): ComposerCommentTypeOption[] {
  const options: ComposerCommentTypeOption[] = [{ value: 'general', label: '普通评论' }]
  if (canMarkQuoterComment) {
    options.push({ value: 'quoter_note', label: '报价员备注' })
    options.push({ value: 'supplier_note', label: '供应商备注' })
  }
  options.push({ value: 'private', label: '私密评论' })
  return options
}
