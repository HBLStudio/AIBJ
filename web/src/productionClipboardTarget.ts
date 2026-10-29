/** Portal menus still belong to the table cell that opened their combobox. */
export function productionClipboardCell(table: HTMLElement, target: EventTarget) {
  if (!(target instanceof Element)) return null
  const direct = target.closest<HTMLElement>('td[data-production-field]')
  if (direct && table.contains(direct)) return direct
  for (const control of table.querySelectorAll<HTMLElement>('[role="combobox"][aria-controls]')) {
    const list = document.getElementById(control.getAttribute('aria-controls') ?? '')
    if ((list?.closest('.ui-menu') ?? list)?.contains(target)) return control.closest<HTMLElement>('td[data-production-field]')
  }
  return null
}

export function productionClipboardAnchor(cell: HTMLElement | null) {
  const row = cell?.closest<HTMLElement>('[data-production-record]')?.dataset.productionRecord
  const field = cell?.dataset.productionField
  return row && field ? { row, field } : null
}
