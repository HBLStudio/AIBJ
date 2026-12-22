import { defaultProductionColumnOrder, defaultProductionFrozenFieldIds, productionColumnStorageKey, productionFieldById } from './productionWorkspaceTypes'
import { pinWorkspaceFrozenColumns } from './workspaceStickyColumns'
import { pinWorkspaceStatusColumn } from './workspaceStatusColumn'

export function reorderProductionListColumns(order: string[], frozen: string[], source: string, target: string, after: boolean) {
  if (source === 'status' || target === 'status' && !after || source === target || !order.includes(source) || !order.includes(target)) return { order, frozen }
  const next = pinWorkspaceFrozenColumns(order, frozen).filter((id) => id !== source)
  next.splice(next.indexOf(target) + (after ? 1 : 0), 0, source)
  const nextFrozen = next.filter((id) => frozen.includes(id))
  const pinnedFrozen = pinWorkspaceStatusColumn(nextFrozen, 'status')
  return { order: pinWorkspaceFrozenColumns(pinWorkspaceStatusColumn(next, 'status'), pinnedFrozen), frozen: pinnedFrozen }
}

export function parseProductionListColumnPreferences(raw: string | null) {
  const requiredColumnsVersion = 3 as const
  const defaults = () => ({ requiredColumnsVersion, order: [...defaultProductionColumnOrder], visible: [...defaultProductionColumnOrder], frozen: [...defaultProductionFrozenFieldIds] })
  try {
    const saved: unknown = JSON.parse(raw ?? '{}')
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return defaults()
    const value = saved as { order?: unknown; hidden?: unknown; frozen?: unknown; requiredColumnsVersion?: unknown }
    const storedOrder = Array.isArray(value.order) ? value.order.filter((id): id is string => typeof id === 'string' && productionFieldById.has(id)) : []
    const order = pinWorkspaceStatusColumn([...new Set([...storedOrder, ...defaultProductionColumnOrder])], 'status')
    const hidden = new Set(Array.isArray(value.hidden) ? value.hidden.filter((id): id is string => typeof id === 'string') : [])
    // Reveal a newly introduced workflow timestamp once, then honor explicit hiding.
    if (storedOrder.length && !storedOrder.includes('pushedAt')) hidden.delete('pushedAt')
    // Reveal the timestamp pair once for layouts saved before update times existed.
    if (storedOrder.includes('createdAt') && !storedOrder.includes('updatedAt')) {
      hidden.delete('createdAt')
      hidden.delete('updatedAt')
    }
    const previousColumnsVersion = typeof value.requiredColumnsVersion === 'number' ? value.requiredColumnsVersion : 0
    const imageChoice = 'needsProductImages'
    if (value.requiredColumnsVersion !== requiredColumnsVersion && (storedOrder.length > 0 || hidden.size > 0)) {
      const restoreImageChoice = previousColumnsVersion < 1 && (hidden.delete(imageChoice) || !storedOrder.includes(imageChoice))
      if (restoreImageChoice) {
        order.splice(order.indexOf(imageChoice), 1)
        const anchors = ['needsMold', 'needsCadConfirmation', 'orderQuantity', 'orderType', 'image', 'sku']
        const anchor = anchors.find((id) => storedOrder.includes(id) && !hidden.has(id)) ?? anchors.find((id) => !hidden.has(id)) ?? 'status'
        order.splice(order.indexOf(anchor) + (anchor === 'needsMold' ? 0 : 1), 0, imageChoice)
      }
      const aiField = 'aiGeneratedSku'
      if (previousColumnsVersion < 3 && (hidden.delete(aiField) || !storedOrder.includes(aiField))) {
        order.splice(order.indexOf(aiField), 1)
        const followerRequirements = order.indexOf('followerRequirements')
        const businessRequirements = order.indexOf('productionRequirements')
        const insertionPoint = followerRequirements >= 0 ? followerRequirements + 1
          : businessRequirements >= 0 && !hidden.has('productionRequirements') ? businessRequirements + 1
            : Math.max(0, order.indexOf('sku') + 1)
        order.splice(insertionPoint, 0, aiField)
      }
    }
    const visible = order.filter((id) => !hidden.has(id))
    const frozenValues = Array.isArray(value.frozen) ? value.frozen as unknown[] : null
    const storedFrozen = frozenValues ? [...new Set(frozenValues.filter((id): id is string => typeof id === 'string' && productionFieldById.has(id)))] : []
    const frozen = frozenValues === null || frozenValues.length > 0 && storedFrozen.length === 0 && !frozenValues.includes('orderStatus') ? [...defaultProductionFrozenFieldIds] : storedFrozen
    return { requiredColumnsVersion, order, visible: pinWorkspaceStatusColumn(visible, 'status'), frozen: pinWorkspaceStatusColumn(frozen, 'status') }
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
