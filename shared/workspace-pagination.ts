export const WORKSPACE_PAGE_SIZES = [10, 50, 100, 500] as const
export const WORKSPACE_MAX_PAGE_SIZE = 500

export function normalizeWorkspacePageSize(size: number) {
  if (size === 20) return 10
  if (size === 200) return 100
  return WORKSPACE_PAGE_SIZES.find((option) => option === size)
}
