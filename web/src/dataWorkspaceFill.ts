import { isDraftDataRecord, isDataWorkspaceCellTabbable, type DataWorkspaceRow } from './dataWorkspaceRecords'

export const DATA_WORKSPACE_ROW_HEIGHT = 40
export const DATA_WORKSPACE_HEADER_HEIGHT = 36
export const MAX_DATA_WORKSPACE_FILL = 200

export function isDataWorkspaceFillable(
  record: { id?: string },
  category: string,
  column: string,
  idField: string,
) {
  return !isDraftDataRecord(record) && isDataWorkspaceCellTabbable(category, column, idField, 'update')
}

export function dataWorkspaceRowIndexAt(
  clientY: number,
  scrollTop: number,
  scrollRectTop: number,
  recordCount: number,
  headerHeight = DATA_WORKSPACE_HEADER_HEIGHT,
  rowHeight = DATA_WORKSPACE_ROW_HEIGHT,
) {
  if (recordCount <= 0) return 0
  const y = clientY - scrollRectTop + scrollTop - headerHeight
  return Math.max(0, Math.min(recordCount - 1, Math.floor(y / rowHeight)))
}

export function dataWorkspaceFillIndexes(originIndex: number, targetIndex: number, recordCount: number) {
  if (recordCount <= 0 || originIndex < 0 || originIndex >= recordCount) return []
  const clampedTarget = Math.max(0, Math.min(recordCount - 1, targetIndex))
  const step = clampedTarget >= originIndex ? 1 : -1
  const indexes: number[] = []
  for (let index = originIndex + step; step > 0 ? index <= clampedTarget : index >= clampedTarget; index += step) {
    indexes.push(index)
  }
  return indexes
}

export function dataWorkspaceFillRange(originIndex: number, targetIndex: number, recordCount: number) {
  if (recordCount <= 0 || originIndex < 0 || originIndex >= recordCount) return null
  const clampedTarget = Math.max(0, Math.min(recordCount - 1, targetIndex))
  return {
    start: Math.min(originIndex, clampedTarget),
    end: Math.max(originIndex, clampedTarget),
  }
}

export function dataWorkspaceFillTargets(
  records: DataWorkspaceRow[],
  originIndex: number,
  targetIndex: number,
  column: string,
  category: string,
  idField: string,
  value: string,
) {
  if (!isDataWorkspaceCellTabbable(category, column, idField, 'update')) return []
  const targets: DataWorkspaceRow[] = []
  for (const index of dataWorkspaceFillIndexes(originIndex, targetIndex, records.length)) {
    const record = records[index]
    if (!record || isDraftDataRecord(record)) continue
    if ((record.values[column] ?? '') === value) continue
    targets.push(record)
    if (targets.length >= MAX_DATA_WORKSPACE_FILL) break
  }
  return targets
}
