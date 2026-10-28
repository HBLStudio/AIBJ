import { useEffect, useRef, useState } from 'react'
import { useProductionTableAttachments } from './useProductionTableAttachments'
import { requestJson } from './apiClient'
import { readableProductionOrderError } from './productionOrderErrors'
import { productionCellInputValue, productionCellPatch, type ProductionCellEditor } from './productionTableEditing'
import type { ProductionListRecord } from './productionWorkspaceTypes'
import type { ProductionFillTarget } from './productionTableFill'

export type ProductionCellDraft = { record: ProductionListRecord; field: string; label: string; editor: ProductionCellEditor; original: string; value: string; status: 'editing' | 'pending' | 'saving' | 'error' | 'saved'; error?: string; baseSaved?: boolean }

export function useProductionTableEditing(onSaved: () => Promise<unknown>, records: ProductionListRecord[]) {
  const attachments = useProductionTableAttachments()
  const [drafts, setDrafts] = useState<Record<string, ProductionCellDraft>>({})
  const draftRef = useRef(drafts)
  const chains = useRef(new Map<string, Promise<boolean>>())
  const batchSavingRef = useRef(false)
  const [batchSaving, setBatchSaving] = useState(false)
  const recordsRef = useRef(records)
  recordsRef.current = records
  const savedSnapshots = useRef(new Map<string, ProductionListRecord[]>())
  const [active, setActive] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const patch = (key: string, draft: ProductionCellDraft | null) => {
    const next = { ...draftRef.current }
    if (draft) next[key] = draft
    else delete next[key]
    draftRef.current = next
    setDrafts(next)
  }
  useEffect(() => {
    const next = { ...draftRef.current }
    let changed = false
    for (const [key, draft] of Object.entries(next)) {
      if (draft.status === 'editing' && !records.some((record) => record.id === draft.record.id)) {
        if (draft.value.trim() === draft.original.trim()) delete next[key]
        else next[key] = { ...draft, status: 'pending' }
        setActive((current) => current === key ? null : current)
        changed = true
      }
      if (draft.status === 'saved' && savedSnapshots.current.get(key) !== records) {
        delete next[key]
        savedSnapshots.current.delete(key)
        changed = true
      }
    }
    if (changed) { draftRef.current = next; setDrafts(next) }
  }, [records])
  const saving = Object.values(drafts).filter((draft) => draft.status === 'saving').length + (attachments.busy ? 1 : 0)
  const failures = Object.entries(drafts).filter(([, draft]) => draft.status === 'error')
  const pendingCount = Object.values(drafts).filter((draft) => draft.status !== 'saved' && (draft.status === 'error' || draft.value.trim() !== draft.original.trim())).length + attachments.pendingCount
  const hasUnsaved = batchSaving || saving > 0 || pendingCount > 0


  const finish = (key: string) => {
    const draft = draftRef.current[key]
    if (!draft || draft.status === 'saving') return
    setActive((current) => current === key ? null : current)
    const unchanged = draft.value.trim() === draft.original.trim()
    patch(key, unchanged ? draft.baseSaved ? { ...draft, status: 'saved' } : null : { ...draft, status: 'pending' })
  }

  const save = async (key: string, refresh = true): Promise<boolean> => {
    const draft = draftRef.current[key]
    if (!draft || draft.status === 'saved') return true
    if (draft.status === 'saving') return false
    setActive((current) => current === key ? null : current)
    if (draft.value.trim() === draft.original.trim() && draft.status !== 'error') { finish(key); return true }
    let body: Record<string, unknown>
    try { body = productionCellPatch(draft.editor, draft.value) } catch (reason) {
      patch(key, { ...draft, status: 'error', error: reason instanceof Error ? reason.message : '请检查输入内容。' })
      return false
    }
    patch(key, { ...draft, status: 'saving', error: undefined })
    const previous = chains.current.get(draft.record.id) ?? Promise.resolve(true)
    const pending = previous.then(async () => {
      try {
        const suffix = draft.editor.endpoint === 'assignment' ? '/assignment-draft' : draft.editor.endpoint === 'supplier' ? '/supplier-draft' : ''
        await requestJson(draft.editor.endpoint === 'handler' ? '/api/production-workspace/batch-assignment' : '/api/production-workspace/' + encodeURIComponent(draft.record.id) + suffix, { method: draft.editor.endpoint === 'handler' ? 'POST' : 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft.editor.endpoint === 'handler' ? { ids: [draft.record.id], handlerId: body.handlerId, submit: false } : body) })
      } catch (reason) {
        patch(key, { ...draft, status: 'error', error: readableProductionOrderError(reason, '保存失败，请重试。') })
        return false
      }
      savedSnapshots.current.set(key, recordsRef.current)
      patch(key, { ...draft, value: draft.value.trim(), status: 'saved' })
      setSaved(true)
      // Refresh failures must not turn an already committed write into a failed save.
      if (refresh) { try { await onSaved() } catch { /* The list displays its own refresh error. */ } }
      return true
    })
    chains.current.set(draft.record.id, pending)
    const success = await pending
    if (chains.current.get(draft.record.id) === pending) chains.current.delete(draft.record.id)
    return success
  }

  const saveAll = async () => {
    if (batchSavingRef.current || chains.current.size) return
    const entries = Object.entries(draftRef.current).filter(([, draft]) => draft.status !== 'saved' && (draft.status === 'error' || draft.value.trim() !== draft.original.trim()))
    if (!entries.length && !attachments.pendingCount) return
    let valid = true
    for (const [key, draft] of entries) {
      if (draft.status === 'editing') finish(key)
      try { productionCellPatch(draft.editor, draft.value) } catch (reason) {
        patch(key, { ...draft, status: 'error', error: reason instanceof Error ? reason.message : '请检查输入内容。' })
        valid = false
      }
    }
    setActive(null)
    if (!valid) return
    batchSavingRef.current = true
    setBatchSaving(true)
    setSaved(false)
    try {
      const keys = entries.map(([key]) => key)
      await Promise.all(Array.from({ length: Math.min(3, keys.length) }, async () => {
        for (;;) { const key = keys.shift(); if (!key) return; await save(key, false) }
      }))
      const savedAttachments = await attachments.saveAll()
      if (savedAttachments) setSaved(true)
      try { await onSaved() } catch { /* Keep successes; retry only reading. */ }
    } finally { batchSavingRef.current = false; setBatchSaving(false) }
  }

  const fillCells = async (targets: ProductionFillTarget[], sourceKey: string) => {
    const result = { staged: 0, skipped: 0 }
    if (batchSavingRef.current || chains.current.size) return { ...result, skipped: targets.length }
    finish(sourceKey)
    for (const target of targets) {
      const key = target.record.id + ':' + target.field
      const busy = Object.values(draftRef.current).some((draft) => draft.record.id === target.record.id && draft.editor.key === target.editor.key && draft.status !== 'saved' && (draft.status === 'error' || draft.value.trim() !== draft.original.trim()))
      const original = draftRef.current[key]?.value ?? productionCellInputValue(target.field, target.record)
      if (busy || original.trim() === target.value.trim()) { result.skipped++; continue }
      patch(key, { ...target, original, status: 'pending', baseSaved: draftRef.current[key]?.status === 'saved' })
      result.staged++
    }
    if (result.staged) setSaved(false)
    return result
  }

  return {
    active, drafts, saving, batchSaving, pendingCount, failures, saved, hasUnsaved, save, saveAll, finish, fillCells, attachments,
    begin: (key: string, field: string, label: string, record: ProductionListRecord, editor: ProductionCellEditor) => {
      if (batchSavingRef.current || chains.current.size) return
      const existing = draftRef.current[key]
      const original = existing?.status === 'saved' ? existing.value : productionCellInputValue(field, record)
      patch(key, existing && existing.status !== 'saved' ? { ...existing, editor, status: 'editing', error: undefined } : { record, field, label, editor, original, value: original, status: 'editing', baseSaved: existing?.status === 'saved' })
      setActive(key)
    },
    change: (key: string, value: string) => { const draft = draftRef.current[key]; if (draft && !batchSavingRef.current) { patch(key, { ...draft, value, error: undefined }); setSaved(false) } },
    cancel: (key: string) => { const draft = draftRef.current[key]; if (draft?.status === 'saving') return; patch(key, draft?.baseSaved ? { ...draft, value: draft.original, status: 'saved', error: undefined } : null); setActive((current) => current === key ? null : current) },
  }
}

export type ProductionTableEditing = ReturnType<typeof useProductionTableEditing>
