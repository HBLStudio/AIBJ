import { dataWorkspaceColumnWidth } from './dataWorkspaceRecords'
import { WORKSPACE_CHECKBOX_COL_WIDTH } from './workspaceStickyColumns'

export const PICKER_INDEX_COL_WIDTH = 64

export function pickerColumnWidth(column: string) {
  return Math.max(150, dataWorkspaceColumnWidth(column))
}

export function pickerFrozenColumns(multiSelect: boolean) {
  if (!multiSelect) return { lefts: new Map<string, number>([['__index', 0]]), lastFrozenId: '__index' }
  return {
    lefts: new Map<string, number>([
      ['__checkbox', 0],
      ['__index', WORKSPACE_CHECKBOX_COL_WIDTH],
    ]),
    lastFrozenId: '__index',
  }
}

export function pickerTableMinWidth(columns: string[], multiSelect: boolean) {
  return (multiSelect ? WORKSPACE_CHECKBOX_COL_WIDTH : 0)
    + PICKER_INDEX_COL_WIDTH
    + columns.reduce((sum, column) => sum + pickerColumnWidth(column), 0)
}
