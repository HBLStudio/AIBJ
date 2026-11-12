import { productionAttachmentFiles } from './productionAttachmentClear'
import { productionAttachmentError, PRODUCTION_ATTACHMENT_MAX_BYTES, type ProductionUploadSlot } from './productionTableAttachments'
import type { ProductionListRecord } from './productionWorkspaceTypes'
import type { ProductionAttachmentDraft } from './useProductionTableAttachments'

export type ProductionImagePasteTarget = { record: ProductionListRecord; field: string; label: string; slot: ProductionUploadSlot; files: File[]; mode: 'replace' | 'append' }
export type ProductionAttachmentSnapshot = Record<string, ProductionAttachmentDraft>

export function productionAttachmentSaveDrafts(drafts: ProductionAttachmentDraft[]): ProductionAttachmentDraft[] {
  if (!drafts.some((draft) => draft.pasteMode)) return drafts
  return drafts.map((draft) => {
    if (draft.pasteMode || !['productImages', 'customerLogos', 'cadImages', 'finalConfirmationImages'].includes(draft.slot)) return draft
    const originals = productionAttachmentFiles(draft.record, draft.field)
    if (originals.some((file) => !file.fileToken)) throw new Error('同单其他图片栏含缺少文件标识的历史附件，请先核对后再保存。')
    return { ...draft, pasteMode: draft.slot === 'cadImages' && draft.files.length ? 'replace' : 'append', expectedAttachments: originals.map((file) => file.fileToken!) }
  })
}

export function stageProductionAttachmentPaste(current: ProductionAttachmentSnapshot, targets: ProductionImagePasteTarget[]): ProductionAttachmentSnapshot {
  const next = { ...current }
  for (const target of targets) {
    if (!target.files.length) continue
    const key = target.record.id + ':' + target.field
    const previous = next[key]
    const record = previous?.record ?? target.record
    const originals = productionAttachmentFiles(record, target.field)
    if (originals.some((file) => !file.fileToken) || target.field === 'image' && record.image && !originals.length) throw new Error('此格含缺少文件标识的历史附件，请先核对原图，未修改此格。')
    const files = target.mode === 'replace' ? [...target.files] : [...(previous?.files ?? []), ...target.files]
    const legacyCadReplacement = previous?.slot === 'cadImages' && !previous.pasteMode && previous.files.length > 0
    const removals = target.mode === 'replace' || legacyCadReplacement ? [...originals] : [...(previous?.removals ?? [])]
    const pasteMode = target.mode === 'replace' || previous?.pasteMode === 'replace' || legacyCadReplacement ? 'replace' : 'append'
    const retained = pasteMode === 'replace' ? 0 : originals.filter((file) => !removals.some((removed) => removed.fileToken === file.fileToken)).length
    const error = productionAttachmentError(target.slot, files, 0)
    if (error || files.length + retained > 10) throw new Error(target.label + '：' + (error ?? '每个附件栏最多保存 10 个文件。'))
    next[key] = { ...target, record, files, removals, pasteMode, expectedAttachments: previous?.expectedAttachments ?? originals.map((file) => file.fileToken!), error: undefined }
  }
  for (const recordId of new Set(targets.map((target) => target.record.id))) {
    const bytes = Object.values(next).filter((draft) => draft.record.id === recordId).flatMap((draft) => draft.files).reduce((sum, file) => sum + file.size, 0)
    if (bytes > PRODUCTION_ATTACHMENT_MAX_BYTES) throw new Error('同一生产单本次上传文件合计不能超过 1024MB。')
  }
  return next
}
