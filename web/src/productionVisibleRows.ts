import type { TableWindowRange } from './tableWindow'

export function productionWindowAllowed(rowCount: number, pageSize: number, needsCompleteRows: boolean) {
  return pageSize >= 50 && rowCount > 20 && !needsCompleteRows
}

export function productionWindowItems(records: readonly { id: string }[], range: TableWindowRange, heights: ReadonlyMap<string, number>, focusedCheckbox: string | null) {
  const items: Array<number | { key: string; height: number }> = []
  const pinned = focusedCheckbox ? records.findIndex((record) => record.id === focusedCheckbox) : -1
  const addGap = (start: number, end: number, height: number) => {
    if (!height) return
    if (pinned < start || pinned >= end) {
      items.push({ key: `gap-${start}`, height })
      return
    }
    let before = 0
    for (let index = start; index < pinned; index++) before += heights.get(records[index].id)!
    const after = height - before - heights.get(records[pinned].id)!
    if (before > 0) items.push({ key: `gap-${start}`, height: before })
    items.push(pinned)
    if (after > 0) items.push({ key: `gap-${pinned + 1}`, height: after })
  }
  addGap(0, range.start, range.topPad)
  for (let index = range.start; index < range.end; index++) items.push(index)
  addGap(range.end, records.length, range.bottomPad)
  return items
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
