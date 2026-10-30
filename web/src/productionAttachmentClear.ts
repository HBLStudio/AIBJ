import type { ProductionAttachment, ProductionListRecord } from './productionWorkspaceTypes'
import type { ProductionAttachmentDraft } from './useProductionTableAttachments'

export function productionAttachmentFiles(record: ProductionListRecord, field: string): ProductionAttachment[] {
  if (field === 'image') return record.productImages ?? []
  return (record[field as 'customerLogos' | 'dxfFiles' | 'packagingImages' | 'cadImages' | 'finalConfirmationImages'] ?? []) as ProductionAttachment[]
}

export function clearProductionAttachmentDraft(draft: ProductionAttachmentDraft): ProductionAttachmentDraft | string {
  const files = productionAttachmentFiles(draft.record, draft.field)
  if (files.some((file) => !file.fileToken) || draft.field === 'image' && draft.record.image && !files.length) return '此格含缺少文件标识的历史附件，暂不能清空，请联系管理员处理。'
  return { ...draft, files: [], removals: [...new Map([...files, ...draft.removals].map((file) => [file.fileToken, file])).values()], error: undefined, clearUndo: { files: [...draft.files], removals: [...draft.removals] } }
}

export function restoreProductionAttachmentDraft(draft: ProductionAttachmentDraft): ProductionAttachmentDraft | undefined {
  if (!draft.clearUndo) return draft
  const { clearUndo, ...rest } = draft
  return clearUndo.files.length || clearUndo.removals.length ? { ...rest, ...clearUndo, error: undefined } : undefined
}
