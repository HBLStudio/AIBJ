import { useRef, useState } from 'react'
import { requestJson } from './apiClient'
import { readableProductionOrderError } from './productionOrderErrors'
import type { ProductionAttachment, ProductionDetail, ProductionListRecord } from './productionWorkspaceTypes'
import { productionAttachmentError, PRODUCTION_ATTACHMENT_MAX_BYTES, type ProductionUploadSlot } from './productionTableAttachments'
import { clearProductionAttachmentDraft, restoreProductionAttachmentDraft } from './productionAttachmentClear'

export type ProductionAttachmentDraft = { record: ProductionListRecord; field: string; label: string; slot: ProductionUploadSlot; files: File[]; removals: ProductionAttachment[]; error?: string; clearUndo?: { files: File[]; removals: ProductionAttachment[] } }

export function useProductionTableAttachments() {
  const [drafts, setDrafts] = useState<Record<string, ProductionAttachmentDraft>>({})
  const draftRef = useRef(drafts)
  const busyRef = useRef(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const update = (next: typeof drafts) => { draftRef.current = next; setDrafts(next) }
  const stage = (record: ProductionListRecord, field: string, label: string, slot: ProductionUploadSlot, incoming: File[]) => {
    if (busyRef.current || !incoming.length) return
    const key = record.id + ':' + field
    const draft = draftRef.current[key]
    const files = [...(draft?.files ?? []), ...incoming]
    const removals = slot === 'cadImages' ? [] : draft?.removals ?? []
    const existing = field === 'image' ? (record.productImages?.length ?? (record.image ? 1 : 0)) : record[field as 'customerLogos' | 'dxfFiles' | 'cadImages' | 'finalConfirmationImages']?.length ?? 0
    const error = productionAttachmentError(slot, files, Math.max(0, existing - removals.length))
    const otherBytes = Object.entries(draftRef.current).filter(([id, draft]) => id !== key && draft.record.id === record.id).flatMap(([, draft]) => draft.files).reduce((sum, file) => sum + file.size, 0)
    if (error || otherBytes + files.reduce((sum, file) => sum + file.size, 0) > PRODUCTION_ATTACHMENT_MAX_BYTES) { setNotice(error ?? '同一生产单本次上传文件合计不能超过 16 MB。'); return }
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
    if (current.files.length || removals.length) next[key] = { ...current, removals, error: undefined, clearUndo: undefined }; else delete next[key]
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
            const detail = await requestJson<ProductionDetail>('/api/production-workspace/' + encodeURIComponent(id))
            for (const [, draft] of entries) {
              const error = productionAttachmentError(draft.slot, draft.files, Math.max(0, (detail[draft.slot]?.length ?? 0) - draft.removals.length))
              if (error) throw new Error(error)
            }
            const body = new FormData()
            body.append('payload', JSON.stringify({ removeAttachments: entries.flatMap(([, draft]) => draft.removals.map((item) => ({ slot: draft.slot, fileToken: item.fileToken }))) }))
            for (const [, draft] of entries) for (const file of draft.files) body.append(draft.slot, file)
            await requestJson('/api/production-workspace/' + encodeURIComponent(id), { method: 'PATCH', body })
            const next = { ...draftRef.current }
            for (const [key] of entries) delete next[key]
            update(next)
            savedCount += entries.length
          } catch (reason) {
            const error = reason instanceof Error && !('status' in reason) ? reason.message : readableProductionOrderError(reason, '附件保存失败，文件已保留，请点击保存重试。')
            const next = { ...draftRef.current }
            for (const [key, draft] of entries) next[key] = { ...draft, error }
            update(next)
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
  const discardAll = () => { if (!busyRef.current) { update({}); setNotice(null) } }
  return { drafts, stage, remove, toggleRemoval, toggleClear, saveAll, discardAll, hasPending, busy, notice, clearNotice: () => setNotice(null), pendingCount: Object.values(drafts).filter((draft) => draft.files.length || draft.removals.length).length }
}

export type ProductionTableAttachments = ReturnType<typeof useProductionTableAttachments>
