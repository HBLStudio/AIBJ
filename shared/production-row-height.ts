export const PRODUCTION_DEFAULT_ROW_HEIGHT = 80
export const PRODUCTION_MIN_ROW_HEIGHT = 56
export const PRODUCTION_MAX_ROW_HEIGHT = 600

export function productionRowHeight(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(PRODUCTION_MIN_ROW_HEIGHT, Math.min(PRODUCTION_MAX_ROW_HEIGHT, Math.round(value)))
    : PRODUCTION_DEFAULT_ROW_HEIGHT
}
