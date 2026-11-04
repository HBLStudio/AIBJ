/** Prefer the largest readable tiles; keep a minimum size and scroll dense cells. */
export function productionAttachmentLayout(count: number, width: number, height: number) {
  const gap = 6
  const minimum = 44
  if (count < 1) return { columns: 1, rows: 1, rowHeight: minimum }
  const maxColumns = Math.min(count, Math.max(1, Math.floor((width + gap) / (minimum + gap))))
  let columns = 1
  let best = -Infinity
  for (let candidate = 1; candidate <= maxColumns; candidate++) {
    const rows = Math.ceil(count / candidate)
    const side = Math.min((width - gap * (candidate - 1)) / candidate, (height - gap * (rows - 1)) / rows)
    if (side > best) { best = side; columns = candidate }
  }
  const rows = Math.ceil(count / columns)
  return { columns, rows, rowHeight: Math.max(minimum, (height - gap * (rows - 1)) / rows) }
}
