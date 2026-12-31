import { useEffect, useMemo, useState } from 'react'
import { contractColumnStorageKey, contractFieldById, defaultContractColumnOrder, defaultContractVisibleFields, mergeContractColumnOrder } from './contractTypes'
import { createDebouncedPreferenceWriter, useWorkspaceColumnPersistence } from './useWorkspaceColumnPersistence'
import { workspaceColumnHeaderMinWidth } from './workspaceListModel'
import { pinWorkspaceFrozenColumns, WORKSPACE_FROZEN_DATA_COLUMN_IDS } from './workspaceStickyColumns'
import { pinWorkspaceStatusColumn } from './workspaceStatusColumn'

const widthKey = 'aibj.contract-table-widths.v1'
const defaultFrozenFields = pinWorkspaceStatusColumn([...WORKSPACE_FROZEN_DATA_COLUMN_IDS], 'contractStatus')
export const contractMinColumnWidth = (field: string) => field === '__actions' ? 144 : Math.max(80, workspaceColumnHeaderMinWidth(contractFieldById.get(field)?.label ?? '操作'))
const clampWidth = (field: string, width: number) => Math.max(contractMinColumnWidth(field), Math.min(1000, Math.round(width)))

function loadColumns() {
  const fallback = { order: [...defaultContractColumnOrder], visible: [...defaultContractVisibleFields], frozen: [...defaultFrozenFields] }
  try {
    const saved = JSON.parse(localStorage.getItem(contractColumnStorageKey) ?? '{}') as { order?: unknown; hidden?: unknown; frozen?: unknown }
    if (!saved || typeof saved !== 'object' || !Array.isArray(saved.order)) return fallback
    const savedOrder = [...new Set(saved.order.filter((id): id is string => typeof id === 'string' && contractFieldById.has(id)))]
    if (!savedOrder.length) return fallback
    const order = mergeContractColumnOrder(savedOrder)
    const hidden = new Set(Array.isArray(saved.hidden) ? saved.hidden : [])
    const frozen = Array.isArray(saved.frozen) ? [...new Set(saved.frozen.filter((id): id is string => typeof id === 'string' && contractFieldById.has(id)))] : fallback.frozen
    const visible = order.filter((id) => !hidden.has(id))
    return {
      order,
      visible: visible.length ? pinWorkspaceStatusColumn(visible, 'contractStatus') : fallback.visible,
      frozen: pinWorkspaceStatusColumn(frozen, 'contractStatus'),
    }
  } catch { return fallback }
}

function loadWidths(): Record<string, number> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(widthKey) ?? '{}')
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {}
    return Object.fromEntries(Object.entries(saved).filter(([field, width]) => (contractFieldById.has(field) || field === '__actions') && typeof width === 'number' && Number.isFinite(width) && width > 0).map(([field, width]) => [field, clampWidth(field, width as number)]))
  } catch { return {} }
}

export function useContractTableColumns() {
  const [initial] = useState(loadColumns)
  const [order, setOrder] = useState(initial.order)
  const [visible, setVisible] = useState(initial.visible)
  const [frozen, setFrozen] = useState(initial.frozen)
  const [widths, setWidths] = useState(loadWidths)
  useWorkspaceColumnPersistence(contractColumnStorageKey, order, visible, frozen)
  const writer = useMemo(() => createDebouncedPreferenceWriter((value) => localStorage.setItem(widthKey, value)), [])
  useEffect(() => { writer.schedule(JSON.stringify(widths)) }, [widths, writer])
  useEffect(() => {
    window.addEventListener('pagehide', writer.flush)
    return () => { window.removeEventListener('pagehide', writer.flush); writer.flush() }
  }, [writer])
  const resetWidth = (field?: string) => setWidths((current) => { const next = { ...current }; if (field) delete next[field]; return field ? next : {} })
  return {
    order, visible, frozen, setVisible,
    widthOf: (field: string, fallback: number) => widths[field] ?? fallback,
    changeWidth: (field: string, width: number) => { if (Number.isFinite(width)) setWidths((current) => ({ ...current, [field]: clampWidth(field, width) })) },
    resetWidth,
    toggle: (id: string) => {
      if (id !== 'contractStatus') setVisible((current) => current.includes(id) ? current.filter((field) => field !== id) : [...current, id])
    },
    toggleFrozen: (id: string) => {
      if (id !== 'contractStatus') setFrozen((current) => current.includes(id) ? current.filter((field) => field !== id) : [...current, id])
    },
    reorder: (source: string, target: string, after: boolean) => {
      if (source === 'contractStatus' || (target === 'contractStatus' && !after) || source === target || !order.includes(source) || !order.includes(target)) return
      const next = pinWorkspaceFrozenColumns(order, frozen).filter((id) => id !== source)
      next.splice(next.indexOf(target) + (after ? 1 : 0), 0, source)
      const nextFrozen = next.filter((id) => frozen.includes(id))
      setOrder(pinWorkspaceFrozenColumns(next, nextFrozen)); setFrozen(nextFrozen)
    },
    reset: () => { setOrder([...defaultContractColumnOrder]); setVisible([...defaultContractVisibleFields]); setFrozen([...defaultFrozenFields]); resetWidth() },
  }
}
