import type { ProductionAttachmentDraft } from './useProductionTableAttachments'
import type { ProductionTableEditing } from './useProductionTableEditing'

export type ProductionDraftChange = {
  key: string
  orderId: string
  orderLabel: string
  label: string
  before: string
  after: string
  attachment?: boolean
  beforeAttachments?: Array<{ name: string; url?: string; contentType?: string }>
  afterAttachments?: Array<{ name: string; url?: string; contentType?: string; file?: File; removed?: boolean }>
  error?: string
}

function recordAttachments(draft: ProductionAttachmentDraft): Array<{ name: string; url?: string; contentType?: string; fileToken?: string }> {
  const record = draft.record
  if (draft.field === 'image' && !record.productImages?.length && record.image) return [{ name: '已有产品图（未提供文件名）', url: record.image, contentType: 'image/*' }]
  return (record[draft.slot] ?? []).map((item) => ({ ...item, name: item.name || '未命名附件' }))
}

export function productionDraftChanges(editing: ProductionTableEditing): ProductionDraftChange[] {
  const text = Object.entries(editing.drafts)
    .filter(([, draft]) => draft.status !== 'saved' && (draft.status === 'error' || draft.value.trim() !== draft.original.trim()))
    .map(([key, draft]) => ({
      key, orderId: draft.record.id, orderLabel: draft.record.businessId || draft.record.id, label: draft.label,
      before: draft.editor.optionLabels?.[draft.original] ?? (draft.original || '（空）'),
      after: draft.editor.optionLabels?.[draft.value] ?? (draft.value || '（空）'),
      error: draft.error,
    }))
  const attachments = Object.entries(editing.attachments.drafts)
    .filter(([, draft]) => draft.files.length || draft.removals.length)
    .map(([key, draft]) => {
      const added = draft.files.length ? `添加 ${draft.files.map((file) => file.name).join('、')}` : ''
      const removed = draft.removals.length ? `移除 ${draft.removals.map((file) => file.name || '未命名附件').join('、')}` : ''
      const original = recordAttachments(draft)
      const removedTokens = new Set(draft.removals.map((item) => item.fileToken))
      const afterAttachments = original.filter((item) => !item.fileToken || !removedTokens.has(item.fileToken))
      if (draft.slot === 'cadImages' && draft.files.length) afterAttachments.length = 0
      const previewAfter = [
        ...afterAttachments,
        ...draft.removals.map((item) => ({ ...item, removed: true })),
        ...draft.files.map((file) => ({ name: file.name, contentType: file.type, file })),
      ]
      return {
        key, orderId: draft.record.id, orderLabel: draft.record.businessId || draft.record.id, label: draft.label,
        before: original.map((item) => item.name).join('\n') || '（空）',
        after: [added, removed, draft.slot === 'cadImages' && draft.files.length ? '替换原 CAD 文件' : ''].filter(Boolean).join('\n'),
        beforeAttachments: original,
        afterAttachments: previewAfter,
        attachment: true, error: draft.error,
      }
    })
  return [...text, ...attachments]
}
