import { useState } from 'react'
import { defaultLaborColumnOrder, defaultLaborVisibleFields, laborColumnStorageKey, laborFieldById } from './laborTypes'
import { useWorkspaceColumnPersistence } from './useWorkspaceColumnPersistence'

export function loadLaborColumns(read: () => string | null) {
  try {
    const saved = JSON.parse(read() ?? '{}') as { order?: unknown; hidden?: unknown }
    const order = Array.isArray(saved.order) ? saved.order.filter((id): id is string => typeof id === 'string' && laborFieldById.has(id)) : []
    const merged = [...new Set([...order, ...defaultLaborColumnOrder])]
    const hidden = new Set(Array.isArray(saved.hidden) ? saved.hidden.filter((id): id is string => typeof id === 'string') : [])
    return { order: merged, visible: merged.filter((id) => !hidden.has(id)) }
  } catch {
    return { order: defaultLaborColumnOrder, visible: defaultLaborVisibleFields }
  }
}

export function useLaborColumns() {
  const [initial] = useState(() => loadLaborColumns(() => localStorage.getItem(laborColumnStorageKey)))
  const [columnOrder, setColumnOrder] = useState(initial.order)
  const [visibleFieldIds, setVisibleFieldIds] = useState(initial.visible)
  useWorkspaceColumnPersistence(laborColumnStorageKey, columnOrder, visibleFieldIds)
  return { columnOrder, setColumnOrder, visibleFieldIds, setVisibleFieldIds }
}
