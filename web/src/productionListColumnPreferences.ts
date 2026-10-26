import { defaultProductionColumnOrder, productionColumnStorageKey, productionFieldById } from './productionWorkspaceTypes'

export function parseProductionListColumnPreferences(raw: string | null) {
  const defaults = () => ({ order: [...defaultProductionColumnOrder], visible: [...defaultProductionColumnOrder] })
  try {
    const saved: unknown = JSON.parse(raw ?? '{}')
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return defaults()
    const value = saved as { order?: unknown; hidden?: unknown }
    const storedOrder = Array.isArray(value.order) ? value.order.filter((id): id is string => typeof id === 'string' && productionFieldById.has(id)) : []
    const order = [...new Set([...storedOrder, ...defaultProductionColumnOrder])]
    const hidden = new Set(Array.isArray(value.hidden) ? value.hidden.filter((id): id is string => typeof id === 'string') : [])
    const visible = order.filter((id) => !hidden.has(id))
    return { order, visible: visible.length ? visible : [...order] }
  } catch {
    return defaults()
  }
}

export function loadProductionListColumnPreferences() {
  try {
    return parseProductionListColumnPreferences(localStorage.getItem(productionColumnStorageKey))
  } catch {
    return parseProductionListColumnPreferences(null)
  }
}
