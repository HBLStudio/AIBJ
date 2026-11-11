import { useEffect, useRef, useState } from 'react'
import { useProductionTableAttachments } from './useProductionTableAttachments'
import { requestJson } from './apiClient'
import { readableProductionOrderError } from './productionOrderErrors'
import { productionCellInputValue, productionCellPatch, type ProductionCellEditor } from './productionTableEditing'
import type { ProductionListRecord } from './productionWorkspaceTypes'
import type { ProductionFillTarget } from './productionTableFill'
import { productionDraftSnapshot, type ProductionDraftSnapshot } from './productionDraftHistory'
import { ProductionWorkspaceDraftHistory } from './productionWorkspaceDraftHistory'
import { stageProductionAttachmentPaste, type ProductionImagePasteTarget, type ProductionAttachmentSnapshot } from './productionAttachmentPaste'

export type ProductionCellDraft = { record: ProductionListRecord; field: string; label: string; editor: ProductionCellEditor; original: string; value: string; status: 'editing' | 'pending' | 'saving' | 'error' | 'saved'; error?: string; baseSaved?: boolean }

export function useProductionTableEditing(onSaved: () => Promise<unknown>, records: ProductionListRecord[]) {
  const history = useRef(new ProductionWorkspaceDraftHistory())
  const historyBatch = useRef(false)
  const attachments = useProductionTableAttachments((before, after) => {
    if (!historyBatch.current) {
      history.current.record({ cells: draftRef.current, attachments: before }, { cells: draftRef.current, attachments: after })
      updateHistory((version) => version + 1)
    }
  })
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
  const transaction = useRef<{ key: string; before: ProductionDraftSnapshot } | null>(null)
  const [, updateHistory] = useState(0)
  const recordHistory = (before: ProductionDraftSnapshot, after: ProductionDraftSnapshot, beforeAttachments: ProductionAttachmentSnapshot = attachments.snapshot()) => {
    if (!historyBatch.current) history.current.record({ cells: before, attachments: beforeAttachments }, { cells: after, attachments: attachments.snapshot() })
  }
  const historyContext = useRef('')
  const resetHistory = () => { history.current.clear(); transaction.current = null; updateHistory((version) => version + 1) }
  const commitTransaction = (key: string) => {
    if (transaction.current?.key !== key) return
    recordHistory(transaction.current.before, draftRef.current)
    transaction.current = null
    updateHistory((version) => version + 1)
  }
  const patch = (key: string, draft: ProductionCellDraft | null) => {
    const next = { ...draftRef.current }
    if (draft) next[key] = draft
    else delete next[key]
    draftRef.current = next
    setDrafts(next)
  }
  useEffect(() => {
    const context = JSON.stringify(records.map((record) => ({ ...record, rowHeight: undefined })))
    if (context !== historyContext.current) {
      historyContext.current = context
      history.current.clear()
      transaction.current = null
      updateHistory((version) => version + 1)
    }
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
    commitTransaction(key)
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
        const suffix = draft.editor.endpoint === 'handler' ? '/handler-assignment' : draft.editor.endpoint === 'assignment' ? '/assignment-draft' : draft.editor.endpoint === 'supplier' ? '/supplier-draft' : ''
        await requestJson('/api/production-workspace/' + encodeURIComponent(draft.record.id) + suffix, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft.editor.endpoint === 'handler' ? { handlerId: body.handlerId } : body) })
      } catch (reason) {
        patch(key, { ...draft, status: 'error', error: readableProductionOrderError(reason, '保存失败，请重试。') })
        return false
      }
      savedSnapshots.current.set(key, recordsRef.current)
      resetHistory()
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

  const hasPending = () => Object.values(draftRef.current).some((draft) => draft.status !== 'saved' && (draft.status === 'error' || draft.value.trim() !== draft.original.trim())) || attachments.hasPending()
  const saveAll = async (): Promise<boolean> => {
    if (batchSavingRef.current || chains.current.size) return false
    const entries = Object.entries(draftRef.current).filter(([, draft]) => draft.status !== 'saved' && (draft.status === 'error' || draft.value.trim() !== draft.original.trim()))
    if (!entries.length && !attachments.hasPending()) return true
    let valid = true
    for (const [key, draft] of entries) {
      if (draft.status === 'editing') finish(key)
      try { productionCellPatch(draft.editor, draft.value) } catch (reason) {
        patch(key, { ...draft, status: 'error', error: reason instanceof Error ? reason.message : '请检查输入内容。' })
        valid = false
      }
    }
    setActive(null)
    if (!valid) return false
    batchSavingRef.current = true
    setBatchSaving(true)
    setSaved(false)
    try {
      const keys = entries.map(([key]) => key)
      await Promise.all(Array.from({ length: Math.min(3, keys.length) }, async () => {
        for (;;) { const key = keys.shift(); if (!key) return; await save(key, false) }
      }))
      const savedAttachments = await attachments.saveAll()
      if (savedAttachments) { setSaved(true); resetHistory() }
      try { await onSaved() } catch { /* Keep successes; retry only reading. */ }
      const complete = !hasPending()
      setSaved(complete)
      return complete
    } finally { batchSavingRef.current = false; setBatchSaving(false) }
  }

  const discardAll = () => {
    if (batchSavingRef.current || chains.current.size || attachments.busy) return
    const next: Record<string, ProductionCellDraft> = {}
    for (const [key, draft] of Object.entries(draftRef.current)) {
      if (draft.status === 'saved') next[key] = draft
      else if (draft.baseSaved) next[key] = { ...draft, value: draft.original, status: 'saved', error: undefined }
    }
    draftRef.current = next; setDrafts(next); setActive(null); setSaved(false)
    resetHistory(); attachments.discardAll()
  }

  const fillCells = async (targets: ProductionFillTarget[], sourceKey: string, replaceDrafts = false) => {
    const result = { staged: 0, skipped: 0, skippedTargets: [] as { target: ProductionFillTarget; reason: string }[] }
    if (batchSavingRef.current || chains.current.size) return { ...result, skipped: targets.length }
    finish(sourceKey)
    const before = productionDraftSnapshot(draftRef.current)
    for (const target of targets) {
      const key = target.record.id + ':' + target.field
      const existing = draftRef.current[key]
      const busy = Object.entries(draftRef.current).some(([draftKey, draft]) => (!replaceDrafts || draftKey !== key) && draft.record.id === target.record.id && draft.editor.key === target.editor.key && draft.status !== 'saved' && (draft.status === 'error' || draft.value.trim() !== draft.original.trim()))
      const current = existing?.value ?? productionCellInputValue(target.field, target.record)
      if (busy || current.trim() === target.value.trim()) { result.skipped++; result.skippedTargets.push({ target, reason: busy ? '同一业务字段已有未保存修改' : '确认时内容已与目标相同' }); continue }
      const original = replaceDrafts && existing && existing.status !== 'saved' ? existing.original : current
      const baseSaved = existing?.baseSaved || existing?.status === 'saved'
      patch(key, target.value.trim() === original.trim() ? baseSaved ? { ...target, original, status: 'saved', baseSaved } : null : { ...target, original, status: 'pending', baseSaved })
      result.staged++
    }
    if (result.staged) { setSaved(false); recordHistory(before, draftRef.current); updateHistory((version) => version + 1) }
    return result
  }
  const pasteCells = async (targets: ProductionFillTarget[], images: ProductionImagePasteTarget[], sourceKey: string) => {
    if (batchSavingRef.current || chains.current.size || attachments.busy) throw new Error('正在保存，请稍后重试。')
    stageProductionAttachmentPaste(attachments.snapshot(), images)
    finish(sourceKey)
    const before = { cells: productionDraftSnapshot(draftRef.current), attachments: attachments.snapshot() }
    historyBatch.current = true
    try {
      const result = await fillCells(targets, sourceKey, true)
      attachments.stageImages(images)
      history.current.record(before, { cells: draftRef.current, attachments: attachments.snapshot() })
      updateHistory((version) => version + 1)
      if (images.length) setSaved(false)
      return { ...result, staged: result.staged + images.length }
    } finally { historyBatch.current = false }
  }

  const travel = (direction: 'undo' | 'redo') => {
    if (batchSavingRef.current || chains.current.size || attachments.busy) return false
    if (transaction.current) finish(transaction.current.key)
    const next = history.current[direction]()
    if (!next) return false
    draftRef.current = next.cells
    setDrafts(next.cells)
    attachments.restore(next.attachments)
    setActive(null)
    setSaved(false)
    updateHistory((version) => version + 1)
    return true
  }

  return {
    active, drafts, saving, batchSaving, pendingCount, failures, saved, hasUnsaved, hasPending, save, saveAll, discardAll, finish, fillCells, pasteCells, attachments,
    canUndo: history.current.canUndo || Boolean(transaction.current && active && drafts[active] && drafts[active].value.trim() !== drafts[active].original.trim()),
    canRedo: history.current.canRedo,
    undo: () => travel('undo'), redo: () => travel('redo'),
    begin: (key: string, field: string, label: string, record: ProductionListRecord, editor: ProductionCellEditor, initialValue?: string) => {
      if (batchSavingRef.current || chains.current.size) return
      if (transaction.current?.key !== key) {
        if (transaction.current) finish(transaction.current.key)
        transaction.current = { key, before: productionDraftSnapshot(draftRef.current) }
      }
      const existing = draftRef.current[key]
      const original = existing?.status === 'saved' ? existing.value : productionCellInputValue(field, record)
      patch(key, existing && existing.status !== 'saved' ? { ...existing, editor, status: 'editing', error: undefined } : { record, field, label, editor, original, value: original, status: 'editing', baseSaved: existing?.status === 'saved' })
      if (initialValue !== undefined) patch(key, { ...draftRef.current[key]!, value: initialValue })
      setActive(key)
    },
    change: (key: string, value: string) => { const draft = draftRef.current[key]; if (draft && !batchSavingRef.current) { patch(key, { ...draft, value, error: undefined }); setSaved(false) } },
    cancel: (key: string) => {
      const draft = draftRef.current[key]
      if (draft?.status === 'saving') return
      if (transaction.current?.key === key) {
        patch(key, transaction.current.before[key] ?? null)
        transaction.current = null
      } else {
        const before = productionDraftSnapshot(draftRef.current)
        patch(key, draft?.baseSaved ? { ...draft, value: draft.original, status: 'saved', error: undefined } : null)
        recordHistory(before, draftRef.current)
      }
      updateHistory((version) => version + 1)
      setActive((current) => current === key ? null : current)
    },
  }
}

export type ProductionTableEditing = ReturnType<typeof useProductionTableEditing>
