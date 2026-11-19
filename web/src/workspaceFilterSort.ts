import type { WorkspaceColumnFilter, WorkspaceFilterLogic, WorkspaceSortRule } from './workspaceListModel'

export type WorkspaceFilterSortDraft = {
  filters: WorkspaceColumnFilter[]
  filterLogic: WorkspaceFilterLogic
  sorts: WorkspaceSortRule[]
}

export function createWorkspaceFilterSortDraft(input: {
  filters: readonly WorkspaceColumnFilter[]
  filterLogic?: WorkspaceFilterLogic
  sorts?: readonly WorkspaceSortRule[]
  /** @deprecated Use sorts. */
  sort?: WorkspaceSortRule | null
}): WorkspaceFilterSortDraft {
  return {
    filters: input.filters.map((filter) => ({
      ...filter,
      values: [...filter.values],
      ...(filter.secondaryValues ? { secondaryValues: [...filter.secondaryValues] } : {}),
    })),
    filterLogic: input.filterLogic === 'or' ? 'or' : 'and',
    sorts: (input.sorts ?? (input.sort ? [input.sort] : [])).map((sort) => ({ ...sort })),
  }
}

export function updateWorkspaceFilterDraft(
  draft: WorkspaceFilterSortDraft,
  field: string,
  next: Omit<WorkspaceColumnFilter, 'field'>,
  occurrence = 0,
): WorkspaceFilterSortDraft {
  const hasValue = Boolean(next.empty || next.values.length || next.secondaryValues?.length)
  const existingIndex = draft.filters.findIndex((filter, index) => filter.field === field && draft.filters.slice(0, index).filter((item) => item.field === field).length === occurrence)
  const filters = draft.filters.slice()

  if (!hasValue) {
    if (existingIndex >= 0) filters.splice(existingIndex, 1)
    return { ...draft, filters }
  }

  const nextFilter: WorkspaceColumnFilter = {
    field,
    ...next,
    values: [...next.values],
    ...(next.secondaryValues ? { secondaryValues: [...next.secondaryValues] } : {}),
  }
  if (existingIndex >= 0) filters[existingIndex] = nextFilter
  else filters.push(nextFilter)
  return { ...draft, filters }
}

export function replaceWorkspaceFilterDraftField(
  draft: WorkspaceFilterSortDraft,
  currentField: string,
  nextField: string,
  occurrence = 0,
): WorkspaceFilterSortDraft {
  if (currentField === nextField) return draft
  const index = draft.filters.findIndex((filter, filterIndex) => filter.field === currentField && draft.filters.slice(0, filterIndex).filter((item) => item.field === currentField).length === occurrence)
  if (index < 0) return draft
  const filters = draft.filters.slice()
  filters[index] = { ...filters[index]!, field: nextField }
  return { ...draft, filters }
}

export function removeWorkspaceFilterDraft(draft: WorkspaceFilterSortDraft, field: string, occurrence = 0): WorkspaceFilterSortDraft {
  let seen = 0
  const index = draft.filters.findIndex((filter) => {
    if (filter.field !== field) return false
    if (seen === occurrence) return true
    seen += 1
    return false
  })
  if (index < 0) return draft
  return {
    ...draft,
    filters: draft.filters.filter((_, filterIndex) => filterIndex !== index),
  }
}

export function clearWorkspaceFilterSortDraft(_draft: WorkspaceFilterSortDraft): WorkspaceFilterSortDraft {
  return { filters: [], filterLogic: 'and', sorts: [] }
}

export function workspaceFilterSortCount(draft: WorkspaceFilterSortDraft): number {
  return draft.filters.length + draft.sorts.length
}
