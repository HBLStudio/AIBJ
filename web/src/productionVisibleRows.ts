import type { TableWindowRange } from './tableWindow'

export function productionWindowAllowed(rowCount: number, pageSize: number, needsCompleteRows: boolean) {
  return pageSize >= 50 && rowCount > 20 && !needsCompleteRows
}

export function productionVisibleRows(input: {
  heights: readonly number[]; scrollTop: number; viewportHeight: number; overscan?: number
}): TableWindowRange {
  const count = input.heights.length
  const complete = { start: 0, end: count, topPad: 0, bottomPad: 0 }
  if (!count || !Number.isFinite(input.viewportHeight) || input.viewportHeight <= 0) return complete
  // Heights come from rendered rows, including status wrapping rather than just
  // the saved row-height preference. Invalid measurements disable the window.
  if (input.heights.some((height) => !Number.isFinite(height) || height <= 0)) return complete
  const offsets = [0]
  for (const height of input.heights) offsets.push(offsets[offsets.length - 1] + height)
  const total = offsets[count]
  const top = Math.min(Math.max(0, Number.isFinite(input.scrollTop) ? input.scrollTop : 0), Math.max(0, total - 1))
  const bottom = Math.min(total, top + input.viewportHeight)
  let first = 0
  while (first < count - 1 && offsets[first + 1] <= top) first++
  let last = first + 1
  while (last < count && offsets[last] < bottom) last++
  const overscan = Math.max(0, Math.floor(input.overscan ?? 4))
  const start = Math.max(0, first - overscan)
  const end = Math.min(count, last + overscan)
  return { start, end, topPad: offsets[start], bottomPad: total - offsets[end] }
}
