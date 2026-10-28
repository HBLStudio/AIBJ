import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type RefObject } from 'react'
import { planProductionTableFill } from './productionTableFill'
import { productionCellEditor, productionCellInputValue, productionCellPatch, type ProductionTableAccess } from './productionTableEditing'
import type { ProductionListRecord } from './productionWorkspaceTypes'
import type { ProductionTableEditing } from './useProductionTableEditing'

type FillDrag = { field: string; sourceId: string; value: string; sourceIndex: number; targetIndex: number; ids: string[]; pointerId: number }

export function useProductionTableFill(records: ProductionListRecord[], access: ProductionTableAccess, editing: ProductionTableEditing, scrollRef: RefObject<HTMLDivElement | null>) {
  const latest = useRef({ records, access, editing, scrollRef })
  latest.current = { records, access, editing, scrollRef }
  const [drag, setDrag] = useState<FillDrag | null>(null)
  const dragRef = useRef<FillDrag | null>(null)
  const [applying, setApplying] = useState(false)
  const applyingRef = useRef(false)
  const [message, setMessage] = useState('')
  const applyRef = useRef<(snapshot: FillDrag) => Promise<void>>(async () => undefined)
  const dragging = drag !== null

  const snapshotFor = (field: string, record: ProductionListRecord, pointerId: number): FillDrag | null => {
    if (applyingRef.current || editing.saving || editing.batchSaving) return null
    const editor = productionCellEditor(field, record, access)
    if (!editor) return null
    const value = editing.drafts[record.id + ':' + field]?.value ?? productionCellInputValue(field, record)
    try { productionCellPatch(editor, value) } catch (reason) { setMessage(reason instanceof Error ? reason.message : '请先检查当前单元格的值。'); return null }
    const sourceIndex = records.findIndex((item) => item.id === record.id)
    if (sourceIndex < 0) return null
    return { field, sourceId: record.id, value, sourceIndex, targetIndex: sourceIndex, ids: records.map((item) => item.id), pointerId }
  }

  applyRef.current = async (snapshot) => {
    if (applyingRef.current || snapshot.targetIndex <= snapshot.sourceIndex) return
    if (records.map((record) => record.id).join('|') !== snapshot.ids.join('|')) { setMessage('列表已变化，已取消本次填充，请重新拖动。'); return }
    const source = records.find((record) => record.id === snapshot.sourceId)
    const sourceValue = source ? editing.drafts[source.id + ':' + snapshot.field]?.value ?? productionCellInputValue(snapshot.field, source) : null
    if (sourceValue !== snapshot.value) { setMessage('源单元格已变化，已取消本次填充。'); return }
    applyingRef.current = true
    setApplying(true)
    try {
      const plan = planProductionTableFill(records, snapshot.field, snapshot.sourceId, snapshot.ids[snapshot.targetIndex], snapshot.value, access)
      setMessage('正在填充 ' + (snapshot.targetIndex - snapshot.sourceIndex) + ' 条…')
      const result = await editing.fillCells(plan.targets, snapshot.sourceId + ':' + snapshot.field)
      const skipped = plan.skipped + plan.unchanged + result.skipped
      setMessage('已填充 ' + result.staged + ' 条，点击保存后提交' + (skipped ? '，跳过 ' + skipped + ' 条（只读、无变化或已有修改）' : ''))
    } catch (reason) { setMessage(reason instanceof Error ? reason.message : '填充失败，请重试。') }
    finally { applyingRef.current = false; setApplying(false) }
  }

  useEffect(() => {
    const current = dragRef.current
    if (!current || current.ids.join('|') === records.map((record) => record.id).join('|')) return
    dragRef.current = null
    setDrag(null)
    setMessage('列表已变化，已取消本次填充，请重新拖动。')
  }, [records])

  useEffect(() => {
    if (!dragging) return
    let point: { x: number; y: number } | null = null
    let frame = 0
    const hit = (x: number, y: number) => {
      const cell = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-production-field]')
      if (!cell || !latest.current.scrollRef.current?.contains(cell) || cell.dataset.productionField !== dragRef.current?.field) return -1
      const id = cell.closest<HTMLElement>('[data-production-record]')?.dataset.productionRecord
      return dragRef.current?.ids.indexOf(id ?? '') ?? -1
    }
    const update = () => {
      const current = dragRef.current
      if (!current || !point) return
      const index = hit(point.x, point.y)
      if (index < 0) return
      const targetIndex = Math.max(current.sourceIndex, index)
      if (targetIndex !== current.targetIndex) { dragRef.current = { ...current, targetIndex }; setDrag(dragRef.current) }
    }
    const scroll = () => {
      const box = latest.current.scrollRef.current
      if (!dragRef.current || !box) return
      if (point) {
        const rect = box.getBoundingClientRect()
        const bottom = Math.min(rect.bottom, window.innerHeight)
        const top = Math.max(rect.top, 0)
        if (point.x >= rect.left && point.x <= rect.right && point.y >= top && point.y <= bottom) {
          const delta = point.y > bottom - 28 ? 12 : point.y < top + 48 ? -12 : 0
          const scroller = box.scrollHeight > box.clientHeight + 1 ? box : document.scrollingElement
          if (delta && scroller) { scroller.scrollTop += delta; update() }
        }
      }
      frame = requestAnimationFrame(scroll)
    }
    const cancel = () => { dragRef.current = null; setDrag(null); setMessage('已取消填充') }
    const move = (event: globalThis.PointerEvent) => {
      if (event.pointerId !== dragRef.current?.pointerId) return
      event.preventDefault()
      point = { x: event.clientX, y: event.clientY }
      update()
    }
    const up = (event: globalThis.PointerEvent) => {
      const current = dragRef.current
      if (!current || event.pointerId !== current.pointerId) return
      const index = hit(event.clientX, event.clientY)
      cancel()
      if (index > current.sourceIndex) void applyRef.current({ ...current, targetIndex: index })
    }
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel() } }
    document.addEventListener('pointermove', move, { passive: false })
    document.addEventListener('pointerup', up)
    document.addEventListener('pointercancel', cancel)
    document.addEventListener('keydown', key, true)
    window.addEventListener('blur', cancel)
    frame = requestAnimationFrame(scroll)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('pointermove', move)
      document.removeEventListener('pointerup', up)
      document.removeEventListener('pointercancel', cancel)
      document.removeEventListener('keydown', key, true)
      window.removeEventListener('blur', cancel)
    }
  }, [dragging])

  const cellState = (field: string, recordId: string) => {
    if (!drag || drag.field !== field) return ''
    const index = drag.ids.indexOf(recordId)
    if (index < drag.sourceIndex || index > drag.targetIndex) return ''
    if (index === drag.sourceIndex) return 'source'
    const record = records.find((item) => item.id === recordId)
    const source = records[drag.sourceIndex]
    const editor = record && productionCellEditor(field, record, access)
    const sourceEditor = source && productionCellEditor(field, source, access)
    const busy = Object.values(editing.drafts).some((draft) => draft.record.id === recordId && draft.editor.key === editor?.key && draft.status !== 'saved')
    return editor && editor.key === sourceEditor?.key && !busy ? 'target' : 'blocked'
  }
  return {
    applying, message, dragging, cellState,
    cellStyle: (field: string, recordId: string): CSSProperties => {
      const state = cellState(field, recordId)
      return state ? { backgroundColor: state === 'blocked' ? '#fff2e8' : '#e5f5ed', boxShadow: 'inset 0 0 0 ' + (state === 'source' ? '2px' : '1px') + (state === 'blocked' ? ' #e8b98e' : ' #21a380') } : {}
    },
    start: (event: PointerEvent<HTMLButtonElement>, field: string, record: ProductionListRecord) => {
      event.preventDefault(); event.stopPropagation()
      if (event.button !== 0) return
      const snapshot = snapshotFor(field, record, event.pointerId)
      if (!snapshot) return
      dragRef.current = snapshot; setDrag(snapshot); setMessage('向下拖动，松开填充；Esc 取消')
    },
    fillNext: (field: string, record: ProductionListRecord) => {
      const snapshot = snapshotFor(field, record, -1)
      if (snapshot && snapshot.sourceIndex + 1 < snapshot.ids.length) void applyRef.current({ ...snapshot, targetIndex: snapshot.sourceIndex + 1 })
    },
  }
}

export type ProductionTableFill = ReturnType<typeof useProductionTableFill>
