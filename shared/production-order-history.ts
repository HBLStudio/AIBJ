export type ProductionHistoryChange = { label: string; before: string; after: string }
export type ProductionHistoryEntry = {
  id: string
  kind: 'change' | 'workflow'
  label: string
  actorName: string
  createdAt: string
  reason: string | null
  changes: ProductionHistoryChange[]
}
export type ProductionHistory = { entries: ProductionHistoryEntry[]; page: number; hasMore: boolean }
