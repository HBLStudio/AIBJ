import { productionFieldById } from './productionWorkspaceTypes'

export const PRODUCTION_MAX_COLUMN_WIDTH = 1000
export const productionColumnWidthKey = (unionId?: string | null) => 'aibj.production-table-widths.v1:' + encodeURIComponent(unionId || 'anonymous')
// Five 32px action targets + four 4px gaps + cell padding and border space.
export const productionMinColumnWidth = (field: string) => field === '__actions' ? 196 : 80

export function clampProductionColumnWidth(field: string, width: number) {
  return Math.max(productionMinColumnWidth(field), Math.min(PRODUCTION_MAX_COLUMN_WIDTH, Math.round(width)))
}

export function parseProductionColumnWidths(raw: string | null): Record<string, number> {
  try {
    const parsed: unknown = JSON.parse(raw ?? '{}')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.fromEntries(Object.entries(parsed).filter(([field, width]) =>
      (productionFieldById.has(field) || field === '__actions') && typeof width === 'number' && Number.isFinite(width) && width > 0,
    ).map(([field, width]) => [field, clampProductionColumnWidth(field, width as number)]))
  } catch { return {} }
}

export function loadProductionColumnWidths(key: string) {
  try { return parseProductionColumnWidths(localStorage.getItem(key)) } catch { return {} }
}
