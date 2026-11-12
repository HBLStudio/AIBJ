import type { ProductionListRecord } from './productionWorkspaceTypes'

/** Pagination is not an external edit. Compare only records we have already seen. */
export class ProductionHistoryContext {
  private scope: string | undefined
  private records = new Map<string, string>()

  update(records: ProductionListRecord[], scope: string): boolean {
    let changed = this.scope !== undefined && this.scope !== scope
    if (this.scope !== scope) { this.scope = scope; this.records.clear() }
    for (const record of records) {
      const signature = JSON.stringify({ ...record, rowHeight: undefined })
      const previous = this.records.get(record.id)
      if (previous !== undefined && previous !== signature) changed = true
      this.records.set(record.id, signature)
    }
    return changed
  }
}
