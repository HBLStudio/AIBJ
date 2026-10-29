import type { ProductionCellDraft } from './useProductionTableEditing'

export type ProductionDraftSnapshot = Record<string, ProductionCellDraft>

export function productionDraftSnapshot(drafts: ProductionDraftSnapshot): ProductionDraftSnapshot {
  return Object.fromEntries(Object.entries(drafts).filter(([, draft]) => draft.status === 'saved' || draft.value.trim() !== draft.original.trim()).map(([key, draft]) => [key, { ...draft, status: draft.status === 'saved' ? 'saved' : 'pending', error: undefined }]))
}

function signature(drafts: ProductionDraftSnapshot) {
  return JSON.stringify(Object.keys(drafts).sort().map((key) => [key, drafts[key]!.value, drafts[key]!.original, drafts[key]!.status === 'saved']))
}

/** Only unsaved field edits are reversible. A successful save resets this history. */
export class ProductionDraftHistory {
  private past: { before: ProductionDraftSnapshot; after: ProductionDraftSnapshot }[] = []
  private future: { before: ProductionDraftSnapshot; after: ProductionDraftSnapshot }[] = []
  get canUndo() { return this.past.length > 0 }
  get canRedo() { return this.future.length > 0 }
  record(before: ProductionDraftSnapshot, after: ProductionDraftSnapshot) {
    const entry = { before: productionDraftSnapshot(before), after: productionDraftSnapshot(after) }
    if (signature(entry.before) === signature(entry.after)) return
    this.past.push(entry)
    if (this.past.length > 50) this.past.shift()
    this.future = []
  }
  undo() {
    const entry = this.past.pop()
    if (!entry) return null
    this.future.push(entry)
    return productionDraftSnapshot(entry.before)
  }
  redo() {
    const entry = this.future.pop()
    if (!entry) return null
    this.past.push(entry)
    return productionDraftSnapshot(entry.after)
  }
  clear() { this.past = []; this.future = [] }
}
