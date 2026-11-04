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
  error?: string
}

function attachmentNames(draft: ProductionAttachmentDraft) {
  const record = draft.record
  if (draft.field === 'image') return record.productImages?.length ? record.productImages.map((item) => item.name || '未命名附件') : record.image ? ['已有产品图（未提供文件名）'] : []
  return (record[draft.slot] ?? []).map((item) => item.name || '未命名附件')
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
      return {
        key, orderId: draft.record.id, orderLabel: draft.record.businessId || draft.record.id, label: draft.label,
        before: attachmentNames(draft).join('\n') || '（空）',
        after: [added, removed, draft.slot === 'cadImages' && draft.files.length ? '替换原 CAD 文件' : ''].filter(Boolean).join('\n'),
        attachment: true, error: draft.error,
      }
    })
  return [...text, ...attachments]
}
