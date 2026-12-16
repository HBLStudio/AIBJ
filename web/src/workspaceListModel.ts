import type { LucideIcon } from 'lucide-react'
import type { QuoteListColumnDateOperator, QuoteListColumnNumberOperator, QuoteListColumnTextOperator } from './QuoteListColumnFilter'

export type WorkspaceField = {
  id: string
  label: string
  type: 'text' | 'number' | 'status' | 'person' | 'time' | 'image'
  icon?: LucideIcon
  options?: string[]
  width?: number
}

export type WorkspaceFilterLogic = 'and' | 'or'
export type WorkspaceSort = { field: string; direction: 'asc' | 'desc' }
export type WorkspaceSortRule = WorkspaceSort
export type WorkspaceDateOperator = QuoteListColumnDateOperator
export type WorkspaceColumnFilter = { field: string; values: string[]; secondaryValues?: string[]; empty?: 'empty' | 'not_empty'; operator?: WorkspaceDateOperator | QuoteListColumnNumberOperator | QuoteListColumnTextOperator }
export type WorkspaceColumnFilterMeta = { field: string; type: 'select' | 'text' | 'date' | 'number' | 'image' | 'materialStyle' | 'dualSelect'; options: string[]; secondaryOptions?: string[] }

/**
 * A search scope only narrows results when there is a search term. Keeping it
 * out of the request while the box is empty avoids reloading the whole list
 * just because the user picked a scope before typing.
 */
export function activeWorkspaceSearchScope(query: string | undefined, searchScope: string | undefined) {
  return query?.trim() ? searchScope : undefined
}

/** th padding + type icon + label gap */
export const WORKSPACE_COLUMN_HEADER_CHROME = 16 + 14 + 5
export const WORKSPACE_LIST_DATETIME_COLUMN_MIN_WIDTH = 168

export function workspaceColumnHeaderMinWidth(label: string) {
  const labelWidth = [...label].reduce((width, char) => width + (char.charCodeAt(0) > 255 ? 13 : 8), 0)
  return WORKSPACE_COLUMN_HEADER_CHROME + labelWidth
}

export const WORKSPACE_SEARCH_DEBOUNCE_MS = 280
export { WORKSPACE_PAGE_SIZES } from '../../shared/workspace-pagination'

export function workspaceSearchCommitDelayMs(draftQuery: string, committedQuery: string) {
  if (draftQuery === committedQuery) return null
  return draftQuery.trim() ? WORKSPACE_SEARCH_DEBOUNCE_MS : 0
}

export function columnFilterMenuPosition(
  rect: { left: number; top?: number; bottom: number },
  viewport: { width: number; height?: number },
  menuWidth = 292,
) {
  const top = rect.bottom + 4
  const left = Math.min(Math.max(8, rect.left), Math.max(8, viewport.width - menuWidth))
  if (viewport.height != null && rect.top != null) {
    const below = viewport.height - top - 8
    const above = rect.top - 12
    const minUsableHeight = 400
    if (below < minUsableHeight) {
      if (above >= minUsableHeight) {
        return { left, top: rect.top - 4, maxHeight: above, transform: 'translateY(-100%)' }
      }
      const maxHeight = Math.max(0, Math.min(540, viewport.height - 16))
      return { left, top: (viewport.height - maxHeight) / 2, maxHeight }
    }
  }
  return {
    left,
    top,
    ...(viewport.height != null ? { maxHeight: Math.max(0, viewport.height - top - 8) } : {}),
  }
}

export function workspaceColumnFilterMeta(fields: WorkspaceField[], _valuesFor: (fieldId: string) => string[]): Map<string, WorkspaceColumnFilterMeta> {
  return new Map(fields.map((field) => {
    const meta = (type: WorkspaceColumnFilterMeta['type'], options: string[] = []): WorkspaceColumnFilterMeta => ({ field: field.id, type, options })
    if (field.id === 'materialStyle') return [field.id, meta('materialStyle')]
    if (field.type === 'time') return [field.id, meta('date')]
    if (field.type === 'number') return [field.id, meta('number')]
    if (field.type === 'image') return [field.id, meta('image')]
    if (field.type === 'status' || (field.options && field.options.length > 0)) return [field.id, meta('select', field.options ?? [])]
    if (field.type === 'person') return [field.id, meta('select')]
    return [field.id, meta('text')]
  }))
}

export function applyWorkspaceColumnFilter(
  current: WorkspaceColumnFilter[],
  field: string,
  next: Omit<WorkspaceColumnFilter, 'field'>,
): WorkspaceColumnFilter[] {
  const hasValue = Boolean(next.empty || next.values.length || next.secondaryValues?.length)
  return [...current.filter((item) => item.field !== field), ...(hasValue ? [{ field, ...next }] : [])]
}

export function mergeWorkspaceFilterMeta(
  fields: WorkspaceField[],
  serverFields: Array<{ field: string; type?: string; options?: string[] }> | undefined,
  valuesFor: (fieldId: string) => string[],
) {
  const local = workspaceColumnFilterMeta(fields, valuesFor)
  if (!serverFields?.length) return local
  const serverByField = new Map(serverFields.map((item) => [item.field, item]))
  return new Map([...local.entries()].map(([id, meta]) => {
    const server = serverByField.get(id)
    if (!server) return [id, meta]
    const options = server.options?.length ? server.options : meta.options
    const type = server.type === 'select' || server.type === 'text' || server.type === 'date' || server.type === 'number' || server.type === 'image' || server.type === 'materialStyle' || server.type === 'dualSelect'
      ? server.type
      : meta.type
    return [id, { field: id, type, options }]
  }))
}

export type WorkspaceListTimeCursor = {
  afterCreatedAt: string
  afterId: string
  afterBatchId?: string | null
  afterSeq?: number | null
}

export function workspaceListSearchParams(input: {
  page: number
  pageSize: number
  query?: string
  searchScope?: string
  status?: string
  category?: string
  scope?: string
  filters?: WorkspaceColumnFilter[]
  filterLogic?: WorkspaceFilterLogic
  sorts?: readonly WorkspaceSortRule[]
  /** @deprecated Use sorts. Kept while old saved links and callers migrate. */
  sort?: WorkspaceSort | null
  cursor?: WorkspaceListTimeCursor | null
}) {
  const params = new URLSearchParams({ page: String(input.page), pageSize: String(input.pageSize) })
  if (input.status) params.set('status', input.status)
  if (input.category) params.set('category', input.category)
  if (input.scope === 'test') params.set('scope', 'test')
  if (input.query?.trim()) params.set('query', input.query.trim())
  if (input.searchScope && input.searchScope !== 'all') params.set('searchScope', input.searchScope)
  if (input.filters?.length) params.set('columnFilters', JSON.stringify(input.filters))
  if (input.filterLogic === 'or' && input.filters?.length) params.set('columnFilterLogic', 'or')
  const sorts = input.sorts ?? (input.sort ? [input.sort] : [])
  if (sorts.length) {
    params.set('sortRules', JSON.stringify(sorts))
    // Keep the first rule in the old shape so older endpoints still receive
    // a useful single-column ordering during the migration.
    params.set('sortField', sorts[0]!.field)
    params.set('sortDirection', sorts[0]!.direction)
  }
  if (input.cursor?.afterCreatedAt && input.cursor.afterId) {
    params.set('afterCreatedAt', input.cursor.afterCreatedAt)
    params.set('afterId', input.cursor.afterId)
    if ('afterBatchId' in input.cursor || 'afterSeq' in input.cursor) {
      params.set('afterBatchId', input.cursor.afterBatchId ?? '')
      params.set('afterSeq', input.cursor.afterSeq == null ? '' : String(input.cursor.afterSeq))
    }
  }
  return params
}

export function parseWorkspaceListTimeCursor(value: unknown): WorkspaceListTimeCursor | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  if (typeof record.afterCreatedAt !== 'string' || typeof record.afterId !== 'string') return null
  if (!record.afterCreatedAt.trim() || !record.afterId.trim()) return null
  const cursor: WorkspaceListTimeCursor = { afterCreatedAt: record.afterCreatedAt, afterId: record.afterId }
  if (!('afterBatchId' in record) && !('afterSeq' in record)) return cursor
  if (record.afterBatchId != null && typeof record.afterBatchId !== 'string') return null
  const afterBatchId = typeof record.afterBatchId === 'string' && record.afterBatchId.trim() ? record.afterBatchId.trim() : null
  let afterSeq: number | null = null
  if (typeof record.afterSeq === 'number') {
    if (!Number.isInteger(record.afterSeq) || record.afterSeq < 1) return null
    afterSeq = record.afterSeq
  } else if (typeof record.afterSeq === 'string' && record.afterSeq.trim()) {
    const seq = Number(record.afterSeq)
    if (!Number.isInteger(seq) || seq < 1) return null
    afterSeq = seq
  } else if (record.afterSeq != null) return null
  return { ...cursor, afterBatchId, afterSeq }
}

export function rememberWorkspaceListPageCursor(
  current: Record<number, WorkspaceListTimeCursor>,
  page: number,
  nextCursor: WorkspaceListTimeCursor | null,
) {
  if (!nextCursor) {
    if (!(page + 1 in current)) return current
    const next = { ...current }
    delete next[page + 1]
    return next
  }
  const existing = current[page + 1]
  if (
    existing?.afterCreatedAt === nextCursor.afterCreatedAt
    && existing.afterId === nextCursor.afterId
    && existing.afterBatchId === nextCursor.afterBatchId
    && existing.afterSeq === nextCursor.afterSeq
  ) return current
  return { ...current, [page + 1]: nextCursor }
}

export function parseWorkspaceListPageInput(raw: string, pageCount: number): number | null {
  const trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const parsed = Number(trimmed)
  if (!Number.isInteger(parsed) || parsed < 1) return null
  return Math.min(parsed, Math.max(1, pageCount))
}
