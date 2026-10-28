export type WorkspaceListDensity = 'compact' | 'standard' | 'comfortable'

export const WORKSPACE_LIST_DENSITIES: Array<{ id: WorkspaceListDensity; label: string; rowHeight: number }> = [
  { id: 'compact', label: '紧凑', rowHeight: 64 },
  { id: 'standard', label: '标准', rowHeight: 80 },
  { id: 'comfortable', label: '舒适', rowHeight: 120 },
]

export const DEFAULT_WORKSPACE_LIST_DENSITY: WorkspaceListDensity = 'standard'

export function workspaceListRowHeight(density: WorkspaceListDensity) {
  return WORKSPACE_LIST_DENSITIES.find((item) => item.id === density)?.rowHeight ?? 80
}

export function workspaceListRowHeightClass(rowHeight: number) {
  if (rowHeight <= 64) return 'h-[64px]'
  if (rowHeight >= 120) return 'h-[120px]'
  return 'h-[80px]'
}

export function workspaceListTextLineCount(rowHeight: number) {
  // Reserve room for the inline editor button's border and padding.
  return Math.max(2, Math.floor((rowHeight - 12) / 20))
}

export const workspaceListTextClampStyle = { WebkitLineClamp: 'var(--workspace-list-text-lines, 3)' }
