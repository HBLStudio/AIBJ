import { parseDecimal } from '../../shared/decimal'
import { formatReferenceFieldValue, isReferenceImageField } from '../../shared/reference-field-types'
import type { DataWorkspaceDisplayRow } from './dataWorkspaceGroup'
import {
  dataWorkspaceCellKind,
  isDataWorkspaceCellTabbable,
  isDraftDataRecord,
  type DataWorkspaceRow,
} from './dataWorkspaceRecords'
import type { ReferenceTableFilterField } from './ReferenceTableFilters'

export const MAX_DATA_WORKSPACE_PASTE_ROWS = 200

export type CellPoint = { recordId: string; column: string }
export type CellRange = { anchor: CellPoint; focus: CellPoint }

type FilterField = Pick<ReferenceTableFilterField, 'label' | 'type'>

export type SelectionBounds = {
  rowStart: number
  rowEnd: number
  colStart: number
  colEnd: number
  anchorRow: number
  anchorCol: number
}

export type SelectionPastePlan = {
  updates: Array<{ id: string; fields: Record<string, string> }>
  changedCells: number
  skippedCells: number
  invalidCells: number
  truncated: 'rows' | 'limit' | null
  focus: CellPoint | null
}

export function formatCellCopyText(record: DataWorkspaceRow, column: string) {
  if (isReferenceImageField(column)) return ''
  return formatReferenceFieldValue(column, record.values[column])
}

function escapeTsvCell(value: string) {
  if (/[\t\n\r"]/.test(value)) return `"${value.replace(/"/g, '""')}"`
  return value
}

export function formatSelectionTsv(grid: string[][]) {
  return grid.map((row) => row.map(escapeTsvCell).join('\t')).join('\n')
}

export function parseSelectionTsv(text: string) {
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const source = normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized
  if (!source) return []
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          cell += '"'
          index += 1
        } else {
          quoted = false
        }
      } else {
        cell += char ?? ''
      }
      continue
    }
    if (char === '"' && cell === '') {
      quoted = true
      continue
    }
    if (char === '\t') {
      row.push(cell)
      cell = ''
      continue
    }
    if (char === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
      continue
    }
    cell += char ?? ''
  }
  if (quoted) {
    row.push(cell)
    rows.push(row)
    return rows
  }
  row.push(cell)
  rows.push(row)
  return rows
}

export function selectionIsGrid(grid: string[][]) {
  return grid.length > 1 || (grid[0]?.length ?? 0) > 1
}

export function selectionBounds(
  rows: DataWorkspaceDisplayRow[],
  columns: string[],
  range: CellRange | null,
): SelectionBounds | null {
  if (!range) return null
  const anchorRow = rows.findIndex((row) => row.kind === 'record' && row.record.id === range.anchor.recordId)
  const focusRow = rows.findIndex((row) => row.kind === 'record' && row.record.id === range.focus.recordId)
  const anchorCol = columns.indexOf(range.anchor.column)
  const focusCol = columns.indexOf(range.focus.column)
  if (anchorRow < 0 || focusRow < 0 || anchorCol < 0 || focusCol < 0) return null
  return {
    rowStart: Math.min(anchorRow, focusRow),
    rowEnd: Math.max(anchorRow, focusRow),
    colStart: Math.min(anchorCol, focusCol),
    colEnd: Math.max(anchorCol, focusCol),
    anchorRow,
    anchorCol,
  }
}

export function selectionGrid(
  rows: DataWorkspaceDisplayRow[],
  columns: string[],
  range: CellRange | null,
) {
  const bounds = selectionBounds(rows, columns, range)
  if (!bounds) return []
  const grid: string[][] = []
  for (let rowIndex = bounds.rowStart; rowIndex <= bounds.rowEnd; rowIndex += 1) {
    const row = rows[rowIndex]
    if (!row || row.kind !== 'record') continue
    const line: string[] = []
    for (let columnIndex = bounds.colStart; columnIndex <= bounds.colEnd; columnIndex += 1) {
      const column = columns[columnIndex]
      line.push(column ? formatCellCopyText(row.record, column) : '')
    }
    grid.push(line)
  }
  return grid
}

export function selectionCellCount(
  rows: DataWorkspaceDisplayRow[],
  columns: string[],
  range: CellRange | null,
) {
  const bounds = selectionBounds(rows, columns, range)
  if (!bounds) return 0
  let count = 0
  const width = bounds.colEnd - bounds.colStart + 1
  for (let rowIndex = bounds.rowStart; rowIndex <= bounds.rowEnd; rowIndex += 1) {
    if (rows[rowIndex]?.kind === 'record') count += width
  }
  return count
}

export function selectionIsSingle(bounds: SelectionBounds | null) {
  return Boolean(bounds && bounds.rowStart === bounds.rowEnd && bounds.colStart === bounds.colEnd)
}

function recordRowsFrom(rows: DataWorkspaceDisplayRow[], start: number) {
  const records: DataWorkspaceRow[] = []
  for (let index = start; index < rows.length; index += 1) {
    const row = rows[index]
    if (row?.kind === 'record') records.push(row.record)
  }
  return records
}

function pasteCellValue(
  record: DataWorkspaceRow,
  column: string,
  raw: string,
  category: string,
  idField: string,
  filterFields: FilterField[],
) {
  if (isDraftDataRecord(record) || !isDataWorkspaceCellTabbable(category, column, idField, 'update')) {
    return { status: 'skip' as const }
  }
  const kind = dataWorkspaceCellKind(category, column, idField, 'update', filterFields)
  if (kind === 'number') {
    const trimmed = raw.trim()
    if (trimmed && parseDecimal(trimmed) == null) return { status: 'invalid' as const }
    const next = trimmed
    const current = record.values[column] ?? ''
    if (current === next || formatReferenceFieldValue(column, current) === formatReferenceFieldValue(column, next)) {
      return { status: 'same' as const }
    }
    return { status: 'write' as const, value: next }
  }
  const current = record.values[column] ?? ''
  if (current === raw) return { status: 'same' as const }
  return { status: 'write' as const, value: raw }
}

export function selectionOrigin(
  rows: DataWorkspaceDisplayRow[],
  columns: string[],
  range: CellRange | null,
): CellPoint | null {
  const bounds = selectionBounds(rows, columns, range)
  if (!bounds) return null
  const row = rows[bounds.rowStart]
  const column = columns[bounds.colStart]
  if (!row || row.kind !== 'record' || !column) return null
  return { recordId: row.record.id, column }
}

export function planSelectionPaste(
  rows: DataWorkspaceDisplayRow[],
  columns: string[],
  range: CellRange | null,
  grid: string[][],
  category: string,
  idField: string,
  filterFields: FilterField[],
): SelectionPastePlan | null {
  const bounds = selectionBounds(rows, columns, range)
  if (!bounds || !grid.length || !grid.some((line) => line.length)) return null
  const records = recordRowsFrom(rows, bounds.rowStart)
  const allowed = Math.min(grid.length, records.length, MAX_DATA_WORKSPACE_PASTE_ROWS)
  let truncated: SelectionPastePlan['truncated'] = null
  if (grid.length > allowed) truncated = allowed < records.length ? 'limit' : 'rows'
  const updates: Array<{ id: string; fields: Record<string, string> }> = []
  let changedCells = 0
  let skippedCells = 0
  let invalidCells = 0
  let width = 1
  for (let rowOffset = 0; rowOffset < allowed; rowOffset += 1) {
    const record = records[rowOffset]
    const line = grid[rowOffset] ?? []
    if (!record) break
    width = Math.max(width, line.length || 1)
    const fields: Record<string, string> = {}
    for (let columnOffset = 0; columnOffset < line.length; columnOffset += 1) {
      const column = columns[bounds.colStart + columnOffset]
      if (!column) continue
      const decision = pasteCellValue(record, column, line[columnOffset] ?? '', category, idField, filterFields)
      if (decision.status === 'skip') skippedCells += 1
      else if (decision.status === 'invalid') invalidCells += 1
      else if (decision.status === 'write') fields[column] = decision.value
    }
    if (!Object.keys(fields).length) continue
    changedCells += Object.keys(fields).length
    updates.push({ id: record.id, fields })
  }
  const lastRecord = records[Math.max(0, allowed - 1)]
  const lastColumn = columns[Math.min(columns.length - 1, bounds.colStart + width - 1)]
  return {
    updates,
    changedCells,
    skippedCells,
    invalidCells,
    truncated,
    focus: lastRecord && lastColumn ? { recordId: lastRecord.id, column: lastColumn } : null,
  }
}

export function selectionPasteMessage(plan: SelectionPastePlan) {
  const parts: string[] = []
  if (plan.truncated === 'limit') parts.push('一次最多粘贴 200 行，其余未写入。')
  else if (plan.truncated === 'rows') parts.push('后面的行还没加载，只粘贴了已加载的单元格。')
  if (plan.invalidCells) parts.push(`有 ${plan.invalidCells} 个单元格不是有效数字，已跳过。`)
  if (!plan.changedCells && plan.skippedCells && !plan.invalidCells) parts.push('这些单元格不能粘贴。')
  return parts.length ? parts.join('') : null
}

export function pastedSelectionRange(origin: CellPoint, focus: CellPoint | null): CellRange | null {
  if (!focus) return null
  return { anchor: origin, focus }
}
