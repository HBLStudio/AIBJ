export type WorkspaceHeaderSelectState = 'none' | 'mixed' | 'page' | 'all'

export type WorkspaceHeaderSelectSnapshot = {
  state: WorkspaceHeaderSelectState
  pageSelected: boolean
  pageSelectedCount: number
  selectedCount: number
  offPageCount: number
}

export type WorkspaceHeaderSelectAction = 'select-page' | 'select-all' | 'clear'

export function workspaceHeaderSelectSnapshot(input: {
  pageIds: string[]
  selectedIds: Iterable<string>
  total: number
}): WorkspaceHeaderSelectSnapshot {
  const selected = input.selectedIds instanceof Set ? input.selectedIds : new Set(input.selectedIds)
  const pageSelectedCount = input.pageIds.reduce((count, id) => count + (selected.has(id) ? 1 : 0), 0)
  const pageSelected = input.pageIds.length > 0 && pageSelectedCount === input.pageIds.length
  const offPageCount = Math.max(0, selected.size - pageSelectedCount)
  const selectedCount = selected.size
  if (selectedCount === 0) return { state: 'none', pageSelected, pageSelectedCount, selectedCount, offPageCount }
  if (input.total > 0 && selectedCount >= input.total && (input.pageIds.length === 0 || pageSelected)) {
    return { state: 'all', pageSelected, pageSelectedCount, selectedCount, offPageCount }
  }
  if (pageSelected && offPageCount === 0) return { state: 'page', pageSelected, pageSelectedCount, selectedCount, offPageCount }
  // A selection that only contains records from other pages must look empty
  // on this page. The selected records are still retained and shown in the
  // status text, but an indeterminate mark would falsely suggest that a row
  // on the current page is selected.
  if (pageSelectedCount === 0) return { state: 'none', pageSelected, pageSelectedCount, selectedCount, offPageCount }
  return { state: 'mixed', pageSelected, pageSelectedCount, selectedCount, offPageCount }
}

export function workspaceHeaderSelectAction(
  snapshot: Pick<WorkspaceHeaderSelectSnapshot, 'state' | 'pageSelected'>,
  input: { pageCount: number; total: number },
): WorkspaceHeaderSelectAction {
  if (snapshot.state === 'all') return 'clear'
  if (snapshot.state === 'page') return input.total > input.pageCount ? 'select-all' : 'clear'
  if (snapshot.state === 'mixed' && snapshot.pageSelected) return 'select-all'
  return 'select-page'
}

export function selectWorkspacePageIds(selectedIds: Iterable<string>, pageIds: string[]) {
  const next = new Set(selectedIds)
  for (const id of pageIds) next.add(id)
  return next
}

export function workspaceListIdsUrl(listUrl: string) {
  const url = new URL(listUrl, 'https://aibj.invalid')
  url.searchParams.set('idsOnly', '1')
  url.searchParams.delete('page')
  url.searchParams.delete('pageSize')
  for (const key of ['afterCreatedAt', 'afterId', 'afterBatchId', 'afterSeq', 'idsPageSize']) url.searchParams.delete(key)
  const query = url.searchParams.toString()
  return query ? `${url.pathname}?${query}` : url.pathname
}

export function workspaceHeaderSelectLabel(
  noun: string,
  snapshot: Pick<WorkspaceHeaderSelectSnapshot, 'state' | 'pageSelected' | 'offPageCount'>,
  total: number,
) {
  if (snapshot.state === 'all') return '取消全部选择'
  if (snapshot.state === 'page' || (snapshot.state === 'mixed' && snapshot.pageSelected)) {
    return total > 0 ? `选择全部 ${total} 条${noun}` : `选择全部${noun}`
  }
  return `全选当前页${noun}${snapshot.offPageCount > 0 ? '（已选其他页）' : ''}`
}

export function workspaceHeaderCheckboxName(
  base: string,
  snapshot: Pick<WorkspaceHeaderSelectSnapshot, 'state' | 'offPageCount'>,
) {
  if (snapshot.state === 'all') return `${base}，已选全部`
  if (snapshot.state === 'page') return `${base}，已选当前页`
  if (snapshot.state === 'mixed') return `${base}，部分已选`
  if (snapshot.offPageCount > 0) return `${base}，已选其他页`
  return base
}

export function workspaceHeaderCheckboxClass(state: WorkspaceHeaderSelectState) {
  const tone = state === 'none'
    ? 'border-[#8aa0a6] bg-white'
    : state === 'all'
      ? 'border-[#087f68] bg-[#087f68] text-white'
      : 'border-[#087f68] bg-white'
  return `inline-flex size-4 items-center justify-center rounded-[3px] border outline-none focus-visible:ring-2 focus-visible:ring-[#087f68] focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 ${tone}`
}

export function workspaceSelectionCountText(
  snapshot: Pick<WorkspaceHeaderSelectSnapshot, 'state' | 'selectedCount' | 'offPageCount'>,
) {
  if (snapshot.selectedCount <= 0) return ''
  const base = `已选择 ${snapshot.selectedCount} 条`
  if (snapshot.state === 'all') return `${base}（全部）`
  if (snapshot.state === 'page') return `${base}（当前页）`
  if (snapshot.offPageCount > 0) return `${base}（含其他页）`
  return base
}
