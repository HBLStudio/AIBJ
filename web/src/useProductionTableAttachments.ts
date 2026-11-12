import { useRef, useState } from 'react'
import { requestJson } from './apiClient'
import { readableProductionOrderError } from './productionOrderErrors'
import type { ProductionAttachment, ProductionDetail, ProductionListRecord } from './productionWorkspaceTypes'
import { productionAttachmentError, PRODUCTION_ATTACHMENT_MAX_BYTES, type ProductionUploadSlot } from './productionTableAttachments'
import { clearProductionAttachmentDraft, restoreProductionAttachmentDraft } from './productionAttachmentClear'
import { productionAttachmentSaveDrafts, stageProductionAttachmentPaste, type ProductionImagePasteTarget, type ProductionAttachmentSnapshot } from './productionAttachmentPaste'

export type ProductionAttachmentDraft = { record: ProductionListRecord; field: string; label: string; slot: ProductionUploadSlot; files: File[]; removals: ProductionAttachment[]; error?: string; pasteMode?: 'replace' | 'append'; expectedAttachments?: string[]; clearUndo?: { files: File[]; removals: ProductionAttachment[] } }

export function useProductionTableAttachments(onChange?: (before: ProductionAttachmentSnapshot, after: ProductionAttachmentSnapshot) => void) {
  const [drafts, setDrafts] = useState<Record<string, ProductionAttachmentDraft>>({})
  const draftRef = useRef(drafts)
  const busyRef = useRef(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const mutationIds = useRef(new Map<string, { signature: string; id: string }>())
  const update = (next: typeof drafts, remember = true) => {
    if (remember) {
      onChange?.(draftRef.current, next)
      const keys = new Set([...Object.keys(draftRef.current), ...Object.keys(next)])
      for (const key of keys) if (draftRef.current[key] !== next[key]) mutationIds.current.delete((next[key] ?? draftRef.current[key])!.record.id)
    }
    draftRef.current = next; setDrafts(next)
  }
  const stageImages = (targets: ProductionImagePasteTarget[]) => {
    if (busyRef.current) throw new Error('正在保存，请稍后重试。')
    update(stageProductionAttachmentPaste(draftRef.current, targets))
    setNotice(null)
  }
  const stage = (record: ProductionListRecord, field: string, label: string, slot: ProductionUploadSlot, incoming: File[]) => {
    if (busyRef.current || !incoming.length) return
    const key = record.id + ':' + field
    const draft = draftRef.current[key]
    if (draft?.pasteMode) { try { stageImages([{ record, field, label, slot, files: incoming, mode: 'append' }]) } catch (reason) { setNotice(reason instanceof Error ? reason.message : '文件未添加，请重试。') }; return }
    const files = [...(draft?.files ?? []), ...incoming]
    const removals = slot === 'cadImages' ? [] : draft?.removals ?? []
    const existing = field === 'image' ? (record.productImages?.length ?? (record.image ? 1 : 0)) : record[field as 'customerLogos' | 'dxfFiles' | 'cadImages' | 'finalConfirmationImages']?.length ?? 0
    const error = productionAttachmentError(slot, files, Math.max(0, existing - removals.length))
    const otherBytes = Object.entries(draftRef.current).filter(([id, draft]) => id !== key && draft.record.id === record.id).flatMap(([, draft]) => draft.files).reduce((sum, file) => sum + file.size, 0)
    if (error || otherBytes + files.reduce((sum, file) => sum + file.size, 0) > PRODUCTION_ATTACHMENT_MAX_BYTES) { setNotice(error ?? '同一生产单本次上传文件合计不能超过 1024MB。'); return }
    update({ ...draftRef.current, [key]: { record, field, label, slot, files, removals } })
    setNotice(null)
  }
  const toggleRemoval = (record: ProductionListRecord, field: string, label: string, slot: ProductionUploadSlot, attachment: ProductionAttachment) => {
    if (busyRef.current || !attachment.fileToken) return
    const key = record.id + ':' + field
    const current = draftRef.current[key] ?? { record, field, label, slot, files: [], removals: [] }
    const exists = current.removals.some((item) => item.fileToken === attachment.fileToken)
    const removals = exists ? current.removals.filter((item) => item.fileToken !== attachment.fileToken) : [...current.removals, attachment]
    const next = { ...draftRef.current }
    if (current.files.length || removals.length) next[key] = { ...current, removals, ...(current.pasteMode === 'replace' && exists ? { pasteMode: 'append' as const } : {}), error: undefined, clearUndo: undefined }; else delete next[key]
    update(next); setNotice(null)
  }
  const remove = (key: string, index: number) => {
    if (busyRef.current) return
    const draft = draftRef.current[key]
    if (!draft) return
    const files = draft.files.filter((_, position) => position !== index)
    const next = { ...draftRef.current }
    if (files.length || draft.removals.length) next[key] = { ...draft, files, error: undefined, clearUndo: undefined }; else delete next[key]
    update(next); setNotice(null)
  }
  const saveAll = async () => {
    if (busyRef.current) return
    const groups = new Map<string, Array<[string, ProductionAttachmentDraft]>>()
    for (const entry of Object.entries(draftRef.current)) if (entry[1].files.length || entry[1].removals.length) groups.set(entry[1].record.id, [...(groups.get(entry[1].record.id) ?? []), entry])
    if (!groups.size) return
    busyRef.current = true; setBusy(true); setNotice(null)
    const queue = [...groups.entries()]
    let savedCount = 0
    try {
      await Promise.all(Array.from({ length: Math.min(3, queue.length) }, async () => {
        for (;;) {
          const group = queue.shift()
          if (!group) return
          const [id, entries] = group
          try {
            const normalized = productionAttachmentSaveDrafts(entries.map(([, draft]) => draft))
            const prepared = entries.map(([key], index) => [key, normalized[index]!] as const)
            const detail = await requestJson<ProductionDetail>('/api/production-workspace/' + encodeURIComponent(id))
            for (const [, draft] of prepared) {
              const existing = draft.pasteMode === 'replace' ? 0 : draft.pasteMode ? (draft.expectedAttachments ?? []).filter((token) => !draft.removals.some((removed) => removed.fileToken === token)).length : Math.max(0, (detail[draft.slot]?.length ?? 0) - draft.removals.length)
              const error = productionAttachmentError(draft.slot, draft.files, draft.pasteMode ? 0 : existing)
              if (error) throw new Error(error)
              if (draft.pasteMode && draft.files.length + existing > 10) throw new Error('每个附件栏最多保存 10 个文件。')
            }
            const body = new FormData()
            const identity = prepared.map(([key, draft]) => [key, draft.files, draft.removals.map((item) => item.fileToken), draft.pasteMode, draft.expectedAttachments])
            const signature = JSON.stringify(identity, (_key, value) => value instanceof File ? [value.name, value.size, value.lastModified] : value)
            let mutation = mutationIds.current.get(id)
            if (!mutation || mutation.signature !== signature) { mutation = { signature, id: crypto.randomUUID() }; mutationIds.current.set(id, mutation) }
            body.append('payload', JSON.stringify({
              removeAttachments: prepared.flatMap(([, draft]) => draft.removals.map((item) => ({ slot: draft.slot, fileToken: item.fileToken }))),
              ...(prepared.some(([, draft]) => draft.pasteMode) ? { attachmentModes: Object.fromEntries(prepared.filter(([, draft]) => draft.pasteMode).map(([, draft]) => [draft.slot, draft.pasteMode])), expectedAttachments: Object.fromEntries(prepared.filter(([, draft]) => draft.pasteMode).map(([, draft]) => [draft.slot, draft.expectedAttachments ?? []])), attachmentMutationId: mutation.id } : {}),
            }))
            for (const [, draft] of prepared) for (const file of draft.files) body.append(draft.slot, file)
            await requestJson('/api/production-workspace/' + encodeURIComponent(id), { method: 'PATCH', body })
            const next = { ...draftRef.current }
            for (const [key] of entries) delete next[key]
            update(next, false)
            mutationIds.current.delete(id)
            savedCount += entries.length
          } catch (reason) {
            const error = reason instanceof Error && !('status' in reason) ? reason.message : readableProductionOrderError(reason, '附件保存失败，文件已保留，请点击保存重试。')
            const next = { ...draftRef.current }
            for (const [key, draft] of entries) next[key] = { ...draft, error }
            update(next, false)
          }
        }
      }))
    } finally { busyRef.current = false; setBusy(false) }
    return savedCount
  }
  const toggleClear = (record: ProductionListRecord, field: string, label: string, slot: ProductionUploadSlot) => {
    if (busyRef.current) return
    const key = record.id + ':' + field
    const current = draftRef.current[key] ?? { record, field, label, slot, files: [], removals: [] }
    const result = current.clearUndo ? restoreProductionAttachmentDraft(current) : clearProductionAttachmentDraft(current)
    if (typeof result === 'string') { setNotice(result); return }
    const next = { ...draftRef.current }
    if (result) next[key] = result; else delete next[key]
    update(next); setNotice(null)
  }
  const hasPending = () => Object.values(draftRef.current).some((draft) => draft.files.length || draft.removals.length)
  const discardAll = () => { if (!busyRef.current) { mutationIds.current.clear(); update({}, false); setNotice(null) } }
  return { drafts, stage, stageImages, editingKey, setEditingKey, snapshot: () => draftRef.current, restore: (next: ProductionAttachmentSnapshot) => { if (!busyRef.current) { mutationIds.current.clear(); update(next, false) } }, remove, toggleRemoval, toggleClear, saveAll, discardAll, hasPending, busy, notice, showNotice: (text: string) => setNotice(text), clearNotice: () => setNotice(null), pendingCount: Object.values(drafts).filter((draft) => draft.files.length || draft.removals.length).length }
}

export type ProductionTableAttachments = ReturnType<typeof useProductionTableAttachments>
