import type { WorkspaceColumnFilter, WorkspaceColumnFilterMeta, WorkspaceFilterLogic, WorkspaceSortRule } from './workspaceListModel'

export type WorkspaceFilterOperator = NonNullable<WorkspaceColumnFilter['operator']> | 'empty' | 'not_empty'
export type WorkspaceFilterOperatorOption = { value: WorkspaceFilterOperator; label: string }

const FILTER_OPERATOR_LABELS: Record<WorkspaceFilterOperator, string> = {
  equals: '等于',
  notEquals: '不等于',
  contains: '包含',
  notContains: '不包含',
  before: '早于',
  after: '晚于',
  onOrBefore: '早于或等于',
  onOrAfter: '晚于或等于',
  greaterThan: '大于',
  greaterOrEqual: '大于等于',
  lessThan: '小于',
  lessOrEqual: '小于等于',
  between: '介于',
  empty: '为空',
  not_empty: '不为空',
}

const FILTER_OPERATOR_ORDER: Record<WorkspaceColumnFilterMeta['type'], readonly WorkspaceFilterOperator[]> = {
  select: ['equals', 'notEquals', 'contains', 'notContains', 'empty', 'not_empty'],
  text: ['equals', 'notEquals', 'contains', 'notContains', 'empty', 'not_empty'],
  date: ['equals', 'before', 'after', 'onOrBefore', 'onOrAfter', 'between', 'empty', 'not_empty'],
  number: ['equals', 'notEquals', 'greaterThan', 'greaterOrEqual', 'lessThan', 'lessOrEqual', 'between', 'empty', 'not_empty'],
  image: ['empty', 'not_empty'],
  materialStyle: ['equals', 'notEquals', 'contains', 'notContains', 'empty', 'not_empty'],
  dualSelect: ['equals', 'notEquals', 'contains', 'notContains', 'empty', 'not_empty'],
}

export function workspaceFilterOperatorOptions(type: WorkspaceColumnFilterMeta['type'] = 'text'): WorkspaceFilterOperatorOption[] {
  return FILTER_OPERATOR_ORDER[type].map((value) => ({ value, label: FILTER_OPERATOR_LABELS[value] }))
}

export function workspaceFilterPanelGeometry(mode: 'filter' | 'sort') {
  return { width: mode === 'filter' ? 480 : 400, rowHeight: 32 as const }
}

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

export function applyWorkspaceHeaderFilter(
  filters: readonly WorkspaceColumnFilter[],
  field: string,
  next: Omit<WorkspaceColumnFilter, 'field'>,
) {
  const remaining = filters.filter((filter) => filter.field !== field)
  return next.empty || next.values.length || next.secondaryValues?.length
    ? [...remaining, { field, ...next, values: [...next.values], ...(next.secondaryValues ? { secondaryValues: [...next.secondaryValues] } : {}) }]
    : remaining
}

export function applyWorkspaceHeaderSort(
  sorts: readonly WorkspaceSortRule[],
  field: string,
  direction: 'asc' | 'desc' | null,
) {
  if (!direction) return sorts.filter((rule) => rule.field !== field)
  const currentIndex = sorts.findIndex((rule) => rule.field === field)
  if (currentIndex >= 0) return sorts.map((rule, index) => index === currentIndex ? { field, direction } : rule)
  return [{ field, direction }, ...sorts.filter((rule) => rule.field !== field).slice(0, 2)]
}
