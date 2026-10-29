import { defaultProductionColumnOrder, defaultProductionFrozenFieldIds, productionColumnStorageKey, productionFieldById } from './productionWorkspaceTypes'

export function parseProductionListColumnPreferences(raw: string | null) {
  const defaults = () => ({ order: [...defaultProductionColumnOrder], visible: [...defaultProductionColumnOrder], frozen: [...defaultProductionFrozenFieldIds] })
  try {
    const saved: unknown = JSON.parse(raw ?? '{}')
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return defaults()
    const value = saved as { order?: unknown; hidden?: unknown; frozen?: unknown }
    const storedOrder = Array.isArray(value.order) ? value.order.filter((id): id is string => typeof id === 'string' && productionFieldById.has(id)) : []
    const order = [...new Set([...storedOrder, ...defaultProductionColumnOrder])]
    const hidden = new Set(Array.isArray(value.hidden) ? value.hidden.filter((id): id is string => typeof id === 'string') : [])
    const visible = order.filter((id) => !hidden.has(id))
    const frozenValues = Array.isArray(value.frozen) ? value.frozen as unknown[] : null
    const storedFrozen = frozenValues ? [...new Set(frozenValues.filter((id): id is string => typeof id === 'string' && productionFieldById.has(id)))] : []
    const frozen = frozenValues === null || frozenValues.length > 0 && storedFrozen.length === 0 ? [...defaultProductionFrozenFieldIds] : storedFrozen
    return { order, visible: visible.length ? visible : [...order], frozen }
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
