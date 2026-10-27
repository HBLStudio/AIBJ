export type WorkspaceListDensity = 'compact' | 'standard' | 'comfortable'

export const WORKSPACE_LIST_DENSITIES: Array<{ id: WorkspaceListDensity; label: string; rowHeight: number }> = [
  { id: 'compact', label: '紧凑', rowHeight: 64 },
  { id: 'standard', label: '标准', rowHeight: 80 },
  { id: 'comfortable', label: '舒适', rowHeight: 96 },
]

export const DEFAULT_WORKSPACE_LIST_DENSITY: WorkspaceListDensity = 'standard'

export function workspaceListRowHeight(density: WorkspaceListDensity) {
  return WORKSPACE_LIST_DENSITIES.find((item) => item.id === density)?.rowHeight ?? 80
}

export function workspaceListRowHeightClass(rowHeight: number) {
  if (rowHeight <= 64) return 'h-[64px]'
  if (rowHeight >= 96) return 'h-[96px]'
  return 'h-[80px]'
}
