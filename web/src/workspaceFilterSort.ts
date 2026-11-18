import type { WorkspaceColumnFilter, WorkspaceSort } from './workspaceListModel'

export type WorkspaceFilterSortDraft = {
  filters: WorkspaceColumnFilter[]
  sort: WorkspaceSort | null
}

export function createWorkspaceFilterSortDraft(input: {
  filters: readonly WorkspaceColumnFilter[]
  sort: WorkspaceSort | null
}): WorkspaceFilterSortDraft {
  return {
    filters: input.filters.map((filter) => ({
      ...filter,
      values: [...filter.values],
      ...(filter.secondaryValues ? { secondaryValues: [...filter.secondaryValues] } : {}),
    })),
    sort: input.sort ? { ...input.sort } : null,
  }
}

export function updateWorkspaceFilterDraft(
  draft: WorkspaceFilterSortDraft,
  field: string,
  next: Omit<WorkspaceColumnFilter, 'field'>,
): WorkspaceFilterSortDraft {
  const hasValue = Boolean(next.empty || next.values.length || next.secondaryValues?.length)
  const existingIndex = draft.filters.findIndex((filter) => filter.field === field)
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

export function removeWorkspaceFilterDraft(draft: WorkspaceFilterSortDraft, field: string): WorkspaceFilterSortDraft {
  return {
    ...draft,
    filters: draft.filters.filter((filter) => filter.field !== field),
  }
}

export function clearWorkspaceFilterSortDraft(_draft: WorkspaceFilterSortDraft): WorkspaceFilterSortDraft {
  return { filters: [], sort: null }
}

export function workspaceFilterSortCount(draft: WorkspaceFilterSortDraft): number {
  return draft.filters.length + (draft.sort ? 1 : 0)
}
