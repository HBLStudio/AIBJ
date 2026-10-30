import { useDetailErrorNotification } from './DetailErrorNotifications'
import { LoadingStatus } from './LoadingStatus'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ImagePlus, Send, X } from 'lucide-react'
import { compressImagesForUpload } from './compressImageForUpload'
import { MAX_IMAGE_UPLOAD_BYTES, MAX_IMAGE_UPLOAD_LABEL } from './uploadLimits'
import { ApiError, requestJson, requestJsonWithIdempotency } from './apiClient'
import { readableApiError } from './errorMessages'
import { bindImageHover, useImagePreview } from './ImagePreview'
import { type ComposerCommentType } from './commentTypeTags'
import { CommentMentionPicker, type MentionCandidate } from './CommentMentionPicker'
import { useCommentMentionCandidates } from './useCommentMentionCandidates'
import { CommentTypePicker } from './CommentTypePicker'
import { UiButton } from './UiButton'
import { CommentMessage } from './CommentMessage'
import {
  canPrivatizeComment,
  fillCommentEditor,
  type CommentAttachment,
  type Mention,
  type QuoteComment,
} from './commentModel'

type Props = {
  recordId: string
  canEdit: boolean
  canMarkQuoterComment: boolean
  endpointPrefix?: string
  refreshKey?: number
  remark?: string | null
  compact?: boolean
}

export function QuoteComments({ recordId, canEdit, canMarkQuoterComment, endpointPrefix = '/api/quotes', refreshKey = 0, remark, compact = false }: Props) {
  const preview = useImagePreview()
  const [comments, setComments] = useState<QuoteComment[]>([])
  const [body, setBody] = useState('')
  const [commentType, setCommentType] = useState<ComposerCommentType>('general')
  const [viewerUnionId, setViewerUnionId] = useState<string | null>(null)
  const [updatingCommentId, setUpdatingCommentId] = useState<string | null>(null)
  const [editingComment, setEditingComment] = useState<QuoteComment | null>(null)
  const [files, setFiles] = useState<File[]>([])
  const [keptAttachments, setKeptAttachments] = useState<CommentAttachment[]>([])
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const notificationErrors = useDetailErrorNotification(error, '评论操作失败')
  const [errorKind, setErrorKind] = useState<'load' | 'send' | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const editor = useRef<HTMLDivElement>(null)
  const [filePreviews, setFilePreviews] = useState<string[]>([])
  const [selectedMentions, setSelectedMentions] = useState<Mention[]>([])
  const [mentionQuery, setMentionQuery] = useState('')
  const [mentionStart, setMentionStart] = useState<number | null>(null)
  const { mentions, setMentions, mentionLoading } = useCommentMentionCandidates(endpointPrefix, recordId, mentionQuery, mentionStart)
  const commentsControllerRef = useRef<AbortController | null>(null)
  const submitControllerRef = useRef<AbortController | null>(null)
  const commentsRequestVersionRef = useRef(0)
  const mountedRef = useRef(true)
  const imageCount = keptAttachments.length + files.length

  const loadComments = useCallback(async () => {
    commentsControllerRef.current?.abort()
    const controller = new AbortController()
    commentsControllerRef.current = controller
    const requestVersion = ++commentsRequestVersionRef.current
    setLoading(true)
    setError(null)
    try {
      const result = await requestJson<{ comments?: QuoteComment[] }>(`${endpointPrefix}/${encodeURIComponent(recordId)}/comments`, { signal: controller.signal })
      if (controller.signal.aborted || requestVersion !== commentsRequestVersionRef.current || !mountedRef.current) return
      setComments((result.comments ?? []).map((comment) => ({ ...comment, attachments: comment.attachments ?? [], mentions: comment.mentions ?? [] })))
      setError(null)
      setErrorKind(null)
    } catch (reason) {
      if (controller.signal.aborted || requestVersion !== commentsRequestVersionRef.current || !mountedRef.current) return
      setError(readableApiError(reason, '评论加载失败'))
      setErrorKind('load')
    } finally {
      if (commentsControllerRef.current === controller) {
        commentsControllerRef.current = null
        if (!controller.signal.aborted && requestVersion === commentsRequestVersionRef.current && mountedRef.current) setLoading(false)
      }
    }
  }, [endpointPrefix, recordId])

  useEffect(() => {
    mountedRef.current = true
    void loadComments()
  }, [loadComments, refreshKey])

  useEffect(() => {
    const controller = new AbortController()
    void requestJson<{ user?: { unionId?: string } }>('/api/auth/me', { signal: controller.signal })
      .then((payload) => {
        if (!controller.signal.aborted && mountedRef.current) setViewerUnionId(payload.user?.unionId ?? null)
      })
      .catch(() => {
        if (!controller.signal.aborted && mountedRef.current) setViewerUnionId(null)
      })
    return () => controller.abort()
  }, [])

  useEffect(() => () => {
    mountedRef.current = false
    commentsControllerRef.current?.abort()
    submitControllerRef.current?.abort()
  }, [])

  useEffect(() => {
    const urls = files.map((file) => URL.createObjectURL(file))
    setFilePreviews(urls)
    return () => urls.forEach((url) => URL.revokeObjectURL(url))
  }, [files])

  const resetComposer = () => {
    setEditingComment(null)
    setBody('')
    if (editor.current) editor.current.textContent = ''
    setFiles([])
    setKeptAttachments([])
    setMentionStart(null)
    setSelectedMentions([])
    setCommentType('general')
  }

  const appendFiles = (incoming: File[]) => {
    const images = incoming.filter((file) => file.type.startsWith('image/'))
    if (!images.length) return
    const validImages = images.filter((file) => file.size <= MAX_IMAGE_UPLOAD_BYTES)
    if (validImages.length !== images.length) {
      setError(`图片不能超过${MAX_IMAGE_UPLOAD_LABEL}，已忽略超限文件。`)
      setErrorKind(null)
    }
    setFiles((previous) => [...previous, ...validImages].slice(0, Math.max(0, 9 - keptAttachments.length)))
  }

  const selectedEditorMentions = () => Array.from(editor.current?.querySelectorAll<HTMLElement>('[data-mention-id]') ?? []).map((element) => ({
    unionId: element.dataset.mentionId ?? '',
    name: element.dataset.mentionName ?? '',
  })).filter((mention) => mention.unionId && mention.name)

  const updateMentionState = () => {
    const selection = window.getSelection()
    if (!editor.current || !selection?.rangeCount || !editor.current.contains(selection.anchorNode)) {
      setMentionStart(null)
      setMentions([])
      return
    }
    const range = selection.getRangeAt(0).cloneRange()
    range.collapse(true)
    const prefix = document.createRange()
    prefix.selectNodeContents(editor.current)
    prefix.setEnd(range.endContainer, range.endOffset)
    const match = prefix.toString().match(/@([^\s@]*)$/)
    if (!match) { setMentionStart(null); setMentions([]); return }
    setMentionStart(prefix.toString().length - match[0].length)
    setMentionQuery(match[1])
  }

  const insertMention = (candidate: MentionCandidate) => {
    if (!editor.current) return
    const selection = window.getSelection()
    let replacement: Range | null = null
    if (selection?.rangeCount && editor.current.contains(selection.anchorNode)) {
      const range = selection.getRangeAt(0)
      const source = range.endContainer.nodeType === Node.TEXT_NODE ? range.endContainer : null
      const text = source?.textContent?.slice(0, range.endOffset) ?? ''
      const match = text.match(/@([^\s@]*)$/)
      if (source && match) {
        replacement = document.createRange()
        replacement.setStart(source, range.endOffset - match[0].length)
        replacement.setEnd(source, range.endOffset)
      }
    }
    if (!replacement) {
      const walker = document.createTreeWalker(editor.current, NodeFilter.SHOW_TEXT)
      let found: { node: Text; start: number; end: number } | null = null
      while (walker.nextNode()) {
        const node = walker.currentNode as Text
        const value = node.textContent ?? ''
        const match = /@([^\s@]*)$/.exec(value)
        if (match) found = { node, start: value.length - match[0].length, end: value.length }
      }
      if (!found) return
      replacement = document.createRange()
      replacement.setStart(found.node, found.start)
      replacement.setEnd(found.node, found.end)
    }
    replacement.deleteContents()
    const chip = document.createElement('span')
    chip.dataset.mentionId = candidate.unionId
    chip.dataset.mentionName = candidate.name
    chip.contentEditable = 'false'
    chip.className = 'rounded-[2px] bg-[#eef5ff] px-0.5 text-[#1677ff] underline decoration-[#1677ff]/50 underline-offset-2'
    chip.textContent = `@${candidate.name}`
    const spacer = document.createTextNode(' ')
    replacement.insertNode(spacer)
    replacement.insertNode(chip)
    const nextRange = document.createRange()
    nextRange.setStartAfter(spacer)
    nextRange.collapse(true)
    selection?.removeAllRanges()
    selection?.addRange(nextRange)
    setBody(editor.current.innerText)
    setSelectedMentions(selectedEditorMentions())
    setMentionStart(null)
    setMentions([])
    editor.current.focus()
  }

  const replaceComment = (comment: QuoteComment) => {
    setComments((previous) => previous.map((item) => item.id !== comment.id ? item : {
      ...item,
      ...comment,
      attachments: comment.attachments ?? item.attachments,
      mentions: comment.mentions ?? item.mentions,
    }))
  }

  const startEdit = (comment: QuoteComment) => {
    setEditingComment(comment)
    setKeptAttachments(comment.attachments)
    setFiles([])
    setError(null)
    setErrorKind(null)
    window.requestAnimationFrame(() => {
      if (!editor.current) return
      fillCommentEditor(editor.current, comment.body, comment.mentions)
      setBody(editor.current.innerText)
      setSelectedMentions(selectedEditorMentions())
      editor.current.focus()
    })
  }

  const setCommentPrivate = async (comment: QuoteComment) => {
    if (!canPrivatizeComment(comment, viewerUnionId, canEdit) || updatingCommentId) return
    setUpdatingCommentId(comment.id)
    setError(null)
    setErrorKind(null)
    try {
      const result = await requestJson<{ comment?: QuoteComment }>(`${endpointPrefix}/${encodeURIComponent(recordId)}/comments/${encodeURIComponent(comment.id)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ commentType: 'private' }),
      })
      if (!mountedRef.current) return
      replaceComment({ ...comment, ...(result.comment ?? { commentType: 'private' as const }) })
    } catch (reason) {
      if (!mountedRef.current) return
      setError(readableApiError(reason, '无法将评论设为仅自己可见'))
      setErrorKind(null)
    } finally {
      if (mountedRef.current) setUpdatingCommentId(null)
    }
  }

  const withdrawComment = async (comment: QuoteComment) => {
    if (updatingCommentId || sending) return
    setUpdatingCommentId(comment.id)
    setError(null)
    setErrorKind(null)
    try {
      const result = await requestJson<{ comment?: QuoteComment }>(`${endpointPrefix}/${encodeURIComponent(recordId)}/comments/${encodeURIComponent(comment.id)}/withdraw`, { method: 'POST' })
      if (!mountedRef.current) return
      if (result.comment) replaceComment(result.comment)
      if (editingComment?.id === comment.id) resetComposer()
    } catch (reason) {
      if (!mountedRef.current) return
      setError(readableApiError(reason, '评论撤回失败'))
    } finally {
      if (mountedRef.current) setUpdatingCommentId(null)
    }
  }

  const submit = async () => {
    const message = body.trim()
    if ((!message && imageCount === 0) || sending) return
    submitControllerRef.current?.abort()
    const controller = new AbortController()
    submitControllerRef.current = controller
    setSending(true)
    setError(null)
    setErrorKind(null)
    const url = editingComment
      ? `${endpointPrefix}/${encodeURIComponent(recordId)}/comments/${encodeURIComponent(editingComment.id)}`
      : `${endpointPrefix}/${encodeURIComponent(recordId)}/comments`
    try {
      const compressed = await compressImagesForUpload(files)
      if (controller.signal.aborted || !mountedRef.current) return
      const form = new FormData()
      form.append('body', message)
      form.append('mentions', JSON.stringify(selectedMentions.filter((candidate) => message.includes(`@${candidate.name}`)).map(({ unionId, name }) => ({ unionId, name }))))
      compressed.forEach((file) => form.append('images', file, file.name))
      if (editingComment) form.append('keepAttachmentIds', JSON.stringify(keptAttachments.map((item) => item.id)))
      else form.append('commentType', commentType)
      const result = await requestJsonWithIdempotency<{ comment?: QuoteComment; error?: string }>(url, {
        method: editingComment ? 'PUT' : 'POST',
        headers: { 'Idempotency-Key': globalThis.crypto.randomUUID() },
        body: form,
        signal: controller.signal,
      })
      if (controller.signal.aborted || !mountedRef.current) return
      if (!result.comment) throw new Error(editingComment ? '评论修改失败' : '评论发送失败')
      if (editingComment) replaceComment(result.comment)
      else setComments((previous) => [...previous, { ...result.comment!, attachments: result.comment!.attachments ?? [], mentions: result.comment!.mentions ?? [] }])
      resetComposer()
    } catch (reason) {
      if (controller.signal.aborted || !mountedRef.current) return
      setError(reason instanceof ApiError && reason.code === 'image_too_large'
        ? `图片不能超过${MAX_IMAGE_UPLOAD_LABEL}。`
        : readableApiError(reason, editingComment ? '评论修改失败' : '评论发送失败'))
      setErrorKind('send')
    } finally {
      if (submitControllerRef.current === controller) {
        submitControllerRef.current = null
        if (mountedRef.current) setSending(false)
      }
    }
  }

  const composerImages = [
    ...keptAttachments.map((item) => ({ key: item.id, name: item.name, url: item.url, existing: true as const })),
    ...files.map((file, index) => ({ key: `${file.name}-${index}`, name: file.name, url: filePreviews[index], existing: false as const, index })),
  ]

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-white">
      <div className={`min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden bg-[#fbfcfc] ${compact ? 'p-2' : 'p-4'}`}>
        <div className={`flex flex-col ${compact ? 'gap-2' : 'gap-3'}`}>
        {remark?.trim() && <section aria-label="生产单备注" className={`rounded-md border border-[#ead9a0] bg-[#fffaf0] ${compact ? 'px-2 py-2' : 'px-3 py-3'}`}>
          <h3 className="text-xs font-semibold text-[#80651f]">生产单备注</h3>
          <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-[#5d5130]">{remark.trim()}</p>
        </section>}
        {loading && <p className={`${compact ? 'py-5' : 'py-8'} text-center text-sm text-[#607078]`}><LoadingStatus>正在加载评论...</LoadingStatus></p>}
        {!loading && !comments.length && !remark?.trim() && errorKind !== 'load' && <div className={`rounded-md border border-dashed border-[#dce5e6] bg-[#f8fafb] ${compact ? 'px-3 py-5' : 'px-4 py-8'} text-center text-sm text-[#607078]`}>暂无评论</div>}
        {comments.map((comment) => (
          <CommentMessage
            key={comment.id}
            comment={comment}
            viewerUnionId={viewerUnionId}
            canEdit={canEdit}
            canPrivatize={canPrivatizeComment(comment, viewerUnionId, canEdit)}
            updating={updatingCommentId === comment.id}
            onEdit={startEdit}
            onWithdraw={(item) => void withdrawComment(item)}
            onPrivatize={(item) => void setCommentPrivate(item)}
          />
        ))}
        {error && <div className="flex items-center gap-2 text-xs text-[#a94a36]">{!notificationErrors && <p className="min-w-0 flex-1">{error}</p>}{errorKind === 'load' && <button type="button" onClick={() => void loadComments()} className="shrink-0 rounded border border-[#f0c5bb] px-2 py-1 font-semibold text-[#a94a36] hover:bg-[#fff7f5]">重试加载</button>}{errorKind === 'send' && <button type="button" onClick={() => void submit()} disabled={sending} className="shrink-0 rounded border border-[#f0c5bb] px-2 py-1 font-semibold text-[#a94a36] hover:bg-[#fff7f5] disabled:opacity-50">{editingComment ? '重试修改' : '重试发送'}</button>}</div>}
        </div>
      </div>
      <div className={`relative shrink-0 border-t border-[#edf1f2] bg-white ${compact ? 'p-2' : 'p-3'}`}>
        {editingComment && (
          <div className="mb-2 flex items-center justify-between gap-2 text-xs text-[#8a6a1f]">
            <p>正在修改评论，提交后会保留原类型并标记修改时间。</p>
            <button type="button" onClick={resetComposer} className="shrink-0 rounded border border-[#ead9a0] px-2 py-1 font-semibold hover:bg-[#fff8e8]">取消修改</button>
          </div>
        )}
        {composerImages.length > 0 && <div className="mb-2 flex gap-2 overflow-x-auto">{composerImages.map((item) => <div key={item.key} className="group relative size-14 shrink-0 overflow-hidden rounded-md border border-[#dce5e6]"><button type="button" aria-label={`放大查看${item.name}`} onClick={() => preview.open(composerImages.filter((image) => image.url).map((image) => ({ url: image.url, name: image.name })), composerImages.filter((image) => image.url).findIndex((image) => image.key === item.key))} {...bindImageHover(preview, item.url ? { url: item.url, name: item.name } : null)} className="size-full cursor-zoom-in"><img src={item.url} alt={item.name} className="size-full object-cover" /></button><button type="button" aria-label={`移除${item.name}`} onClick={() => item.existing ? setKeptAttachments((previous) => previous.filter((attachment) => attachment.id !== item.key)) : setFiles((previous) => previous.filter((_, itemIndex) => itemIndex !== item.index))} className="absolute right-0 top-0 z-[1] grid size-5 place-items-center bg-[#1f3038]/75 text-white"><X size={12} /></button></div>)}</div>}
        {mentionStart !== null && (
          <CommentMentionPicker
            query={mentionQuery}
            loading={mentionLoading}
            candidates={mentions}
            onQueryChange={setMentionQuery}
            onSelect={insertMention}
            onClose={() => { setMentionStart(null); setMentions([]); editor.current?.focus() }}
          />
        )}
        <div
          ref={editor}
          contentEditable={canEdit}
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          data-placeholder={canEdit ? (editingComment ? '修改评论，或粘贴图片' : '写下评论，或粘贴图片') : '当前不可发表评论'}
          aria-disabled={!canEdit}
          onInput={() => { setBody(editor.current?.innerText ?? ''); setSelectedMentions(selectedEditorMentions()); updateMentionState() }}
          onPaste={(event) => { if (!canEdit) { event.preventDefault(); return } const pasted = Array.from(event.clipboardData.files); if (pasted.some((file) => file.type.startsWith('image/'))) { event.preventDefault(); appendFiles(pasted) } }}
          onKeyDown={(event) => {
            if (!canEdit) { event.preventDefault(); return }
            if (event.key === 'Escape') { setMentionStart(null); setMentions([]); if (editingComment) resetComposer(); return }
            if (event.key === 'Enter' && mentionStart !== null && mentions[0]) { event.preventDefault(); insertMention(mentions[0]); return }
            if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void submit() }
          }}
          className={`${compact ? 'min-h-[56px] px-2 py-1.5' : 'min-h-[76px] px-3 py-2'} w-full min-w-0 overflow-hidden whitespace-pre-wrap break-all rounded-md border border-[#dce5e6] text-sm leading-5 outline-none empty:before:content-[attr(data-placeholder)] empty:before:text-[#607078] ${canEdit ? 'text-[#2a3c45] focus:border-[#6fb9aa] focus:ring-2 focus:ring-[#d9f3eb]' : 'cursor-not-allowed bg-[#f8fafb] text-[#607078]'}`}
        />
        <div className="mt-2 flex items-center justify-between">
          <div className="flex items-center gap-1">
            <button type="button" aria-label="添加图片" title="添加图片" disabled={!canEdit || imageCount >= 9} onClick={() => fileInput.current?.click()} className="grid size-8 place-items-center rounded-md text-[#607078] hover:bg-[#ecfaf4] hover:text-[#087f68] disabled:opacity-50"><ImagePlus size={18} /><span className="sr-only">添加图片</span></button>
            {canEdit && !editingComment && <CommentTypePicker value={commentType} onChange={setCommentType} canMarkQuoterComment={canMarkQuoterComment} disabled={!canEdit} />}
          </div>
          <input ref={fileInput} type="file" accept="image/*" multiple disabled={!canEdit} className="hidden" onChange={(event) => { appendFiles(Array.from(event.target.files ?? [])); event.target.value = '' }} />
          <UiButton type="button" aria-label={editingComment ? '提交修改' : '发送评论'} title={editingComment ? '提交修改' : '发送评论'} disabled={!canEdit || sending || (!body.trim() && imageCount === 0)} onClick={() => void submit()} className="w-8 px-0" variant="primary" size="sm" icon={Send} iconSize={16} />
        </div>
      </div>
    </div>
  )
}
