export type WorkspaceHeaderSelectState = 'none' | 'mixed' | 'page'

export type WorkspaceHeaderSelectSnapshot = {
  state: WorkspaceHeaderSelectState
  pageSelected: boolean
  pageSelectedCount: number
  selectedCount: number
  offPageCount: number
}

export type WorkspaceHeaderSelectAction = 'select-page' | 'clear-page'

export function workspaceHeaderSelectSnapshot(input: {
  pageIds: string[]
  selectedIds: Iterable<string>
}): WorkspaceHeaderSelectSnapshot {
  const selected = input.selectedIds instanceof Set ? input.selectedIds : new Set(input.selectedIds)
  const pageSelectedCount = input.pageIds.reduce((count, id) => count + (selected.has(id) ? 1 : 0), 0)
  const pageSelected = input.pageIds.length > 0 && pageSelectedCount === input.pageIds.length
  const offPageCount = Math.max(0, selected.size - pageSelectedCount)
  const selectedCount = selected.size
  if (selectedCount === 0) return { state: 'none', pageSelected, pageSelectedCount, selectedCount, offPageCount }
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
): WorkspaceHeaderSelectAction {
  if (snapshot.pageSelected) return 'clear-page'
  return 'select-page'
}

export function selectWorkspacePageIds(selectedIds: Iterable<string>, pageIds: string[]) {
  const next = new Set(selectedIds)
  for (const id of pageIds) next.add(id)
  return next
}

export function clearWorkspacePageIds(selectedIds: Iterable<string>, pageIds: string[]) {
  const page = new Set(pageIds)
  return new Set([...selectedIds].filter((id) => !page.has(id)))
}

export function workspaceHeaderSelectLabel(
  noun: string,
  snapshot: Pick<WorkspaceHeaderSelectSnapshot, 'state' | 'pageSelected' | 'offPageCount'>,
) {
  if (snapshot.pageSelected) return `取消选择当前页${noun}`
  return `全选当前页${noun}${snapshot.offPageCount > 0 ? '（已选其他页）' : ''}`
}

export function workspaceHeaderCheckboxName(
  base: string,
  snapshot: Pick<WorkspaceHeaderSelectSnapshot, 'state' | 'offPageCount'>,
) {
  if (snapshot.state === 'page') return `${base}，已选当前页`
  if (snapshot.state === 'mixed') return `${base}，部分已选`
  if (snapshot.offPageCount > 0) return `${base}，已选其他页`
  return base
}

export function workspaceHeaderCheckboxClass(state: WorkspaceHeaderSelectState) {
  const tone = state === 'none'
    ? 'border-[#8aa0a6] bg-white'
    : 'border-[#087f68] bg-white'
  return `inline-flex size-4 items-center justify-center rounded-[3px] border outline-none focus-visible:ring-2 focus-visible:ring-[#087f68] focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 ${tone}`
}

export function workspaceSelectionCountText(
  snapshot: Pick<WorkspaceHeaderSelectSnapshot, 'state' | 'selectedCount' | 'offPageCount'>,
) {
  if (snapshot.selectedCount <= 0) return ''
  const base = `已选择 ${snapshot.selectedCount} 条`
  if (snapshot.state === 'page') return `${base}（当前页）`
  if (snapshot.offPageCount > 0) return `${base}（含其他页）`
  return base
}
