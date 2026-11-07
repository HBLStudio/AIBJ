import { DataWorkspaceTableEmptyState, DataWorkspaceTableStatus } from './DataWorkspaceTableStatus'
import type { CellEdit, DataWorkspaceTableProps } from './DataWorkspaceTable.types'
import { DataWorkspaceTableHead } from './DataWorkspaceTableHead'
import { useEffect, useMemo, useRef, useState } from 'react'
import { DataWorkspaceTableFilter } from './DataWorkspaceTableFilter'
import {
  dataWorkspaceCellKind,
  dataWorkspaceColumnWidth,
  dataWorkspaceTableMinWidth,
  DATA_WORKSPACE_ACTION_COLUMN_WIDTH,
  DATA_WORKSPACE_SYNC_COLUMN_WIDTH,
  DRAFT_RECORD_ID,
  isDataWorkspaceCellWritable,
  type DataWorkspaceRow,
} from './dataWorkspaceRecords'
import {
  DATA_WORKSPACE_ROW_HEIGHT,
  dataWorkspaceFillRange,
  isDataWorkspaceFillable,
} from './dataWorkspaceFill'
import { tableWindowRange } from './tableWindow'
import {
  dataWorkspaceDisplayRows,
  dataWorkspaceGroupedFillTargets,
} from './dataWorkspaceGroup'
import { DataWorkspaceGroupHeader } from './DataWorkspaceGroupHeader'
import { DataWorkspaceTableRow } from './DataWorkspaceTableRow'
import { referenceIdRuleFor } from '../../shared/reference-ids'
import {
  selectionBounds,
  selectionCellCount,
  selectionIsSingle,
  selectionOrigin,
} from './dataWorkspaceSelection'
import { useDataWorkspaceCellSelection } from './useDataWorkspaceCellSelection'
import { useDataWorkspaceFillDrag, type DataWorkspaceFillDrag } from './useDataWorkspaceFillDrag'
import { useDataWorkspaceImagePaste } from './useDataWorkspaceImagePaste'
import { usePurchaserPeople } from './usePurchaserPeople'
import { useDataWorkspaceEditorScroll } from './useDataWorkspaceEditorScroll'

export type { DataWorkspaceRow }


export function DataWorkspaceTable({
  readOnly = false,
  category,
  columns,
  idField,
  records,
  loading,
  loadingMore,
  hasMore,
  total,
  filterFields,
  columnFilters,
  groupFields = [],
  sortField,
  sortDirection,
  savingRecordIds,
  filling,
  onColumnFiltersChange,
  onSort,
  onLoadMore,
  onSaveCell,
  onSaveFill,
  onSavePaste,
  onSaveImages,
  onError,
  onDelete,
  onViewHistory,
}: DataWorkspaceTableProps) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement | HTMLTextAreaElement>(null)
  const editingRef = useRef<CellEdit | null>(null)
  const committingRef = useRef(false)
  const fillRef = useRef<DataWorkspaceFillDrag | null>(null)
  const activateRef = useRef<(record: DataWorkspaceRow, column: string) => void>(() => undefined)
  const commitRef = useRef<() => Promise<void>>(async () => undefined)
  const discardRef = useRef<() => void>(() => undefined)
  const [collapsedKeys, setCollapsedKeys] = useState<ReadonlySet<string>>(() => new Set())
  const [scrollTop, setScrollTop] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(480)
  const [openFilter, setOpenFilter] = useState<{ column: string; rect: DOMRect } | null>(null)
  const [extraOptions, setExtraOptions] = useState<Record<string, string[]>>({})
  const [editing, setEditing] = useState<CellEdit | null>(null)
  const [fill, setFill] = useState<DataWorkspaceFillDrag | null>(null)
  editingRef.current = editing
  fillRef.current = fill
  const groupingKey = groupFields.join('\0')
  const displayRows = useMemo(
    () => dataWorkspaceDisplayRows(records, groupingKey ? groupingKey.split('\0') : [], collapsedKeys),
    [records, groupingKey, collapsedKeys],
  )
  const displayRowsRef = useRef(displayRows)
  displayRowsRef.current = displayRows
  const busy = Boolean(filling) || savingRecordIds.size > 0
  const { users: people, labels: purchaserLabels } = usePurchaserPeople(category)
  const colSpan = columns.length + 2
  const actionWidth = category === '供应商花名册' ? 112 : DATA_WORKSPACE_ACTION_COLUMN_WIDTH
  const tableMinWidth = dataWorkspaceTableMinWidth(columns) + actionWidth - DATA_WORKSPACE_ACTION_COLUMN_WIDTH
  const { start, end, topPad, bottomPad } = tableWindowRange({
    scrollTop,
    viewportHeight,
    rowCount: displayRows.length,
    rowHeight: DATA_WORKSPACE_ROW_HEIGHT,
  })
  const fillRange = fill ? dataWorkspaceFillRange(fill.originIndex, fill.targetIndex, displayRows.length) : null
  const fillCount = fill
    ? dataWorkspaceGroupedFillTargets(displayRows, fill.originIndex, fill.targetIndex, fill.column, category, idField, fill.value).length
    : 0
  const needsMaterial = referenceIdRuleFor(category).withMaterial
  const { range, selectCell, onCellPointerDown } = useDataWorkspaceCellSelection({
    category,
    columns,
    idField,
    groupingKey,
    displayRows,
    filterFields,
    busy,
    readOnly,
    scrollRef,
    editingRef,
    activateRef,
    commitRef,
    discardRef,
    onSavePaste,
    onError,
  })
  const selection = useMemo(
    () => selectionBounds(displayRows, columns, range),
    [displayRows, columns, range],
  )
  const selectedCount = useMemo(
    () => selectionCellCount(displayRows, columns, range),
    [displayRows, columns, range],
  )
  const selected = selectionIsSingle(selection) ? selectionOrigin(displayRows, columns, range) : null
  const setPasteHover = useDataWorkspaceImagePaste({
    disabled: busy || readOnly,
    selected,
    records,
    onSave: (record, column, plan) => { void onSaveImages(record, column, plan) },
    onError,
  })
  useDataWorkspaceFillDrag({
    fill,
    setFill,
    fillRef,
    scrollRef,
    displayRowsRef,
    category,
    idField,
    onSaveCell,
    onSaveFill,
  })

  useEffect(() => {
    const node = scrollRef.current
    if (!node) return
    const update = () => {
      setViewportHeight(node.clientHeight)
      setScrollTop(node.scrollTop)
    }
    const frame = requestAnimationFrame(update)
    const observer = new ResizeObserver(update)
    observer.observe(node)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [displayRows.length, columns.length])

  useEffect(() => {
    setEditing(null)
    setFill(null)
    setCollapsedKeys(new Set())
  }, [category, groupingKey])

  const editingKey = editing ? `${editing.recordId}:${editing.column}` : ''
  const finishScrollEdit = () => {
    const current = editingRef.current
    if (!current || committingRef.current) return
    editingRef.current = null
    setEditing(null)
    const record = records.find((item) => item.id === current.recordId)
    if (!record || (record.values[current.column] ?? '') === current.value) return
    void onSaveCell(record, current.column, current.value)
  }
  const finishScrolledEdit = useDataWorkspaceEditorScroll({ editingKey, scrollRef, inputRef, onScrollEdit: finishScrollEdit })

  const handleScroll = () => {
    const node = scrollRef.current
    if (!node) return
    setOpenFilter(null)
    finishScrolledEdit()
    setScrollTop(node.scrollTop)
    setViewportHeight(node.clientHeight)
    if (hasMore && !loadingMore && node.scrollTop + node.clientHeight > node.scrollHeight - 480) onLoadMore()
  }

  const rememberSelectOption = (column: string, value: string) => {
    const trimmed = value.trim()
    if (!trimmed) return
    setExtraOptions((current) => {
      const existing = current[column] ?? []
      if (existing.includes(trimmed)) return current
      return { ...current, [column]: [...existing, trimmed] }
    })
  }

  const commitEdit = async (nextColumn?: string | null, valueOverride?: string) => {
    const current = editingRef.current
    if (!current || committingRef.current) return
    if (valueOverride !== undefined) {
      current.value = valueOverride
      editingRef.current = current
    }
    const record = records.find((item) => item.id === current.recordId)
    if (!record) {
      setEditing(null)
      return
    }
    rememberSelectOption(current.column, current.value)
    committingRef.current = true
    try {
      const saved = await onSaveCell(record, current.column, current.value)
      if (nextColumn && saved) {
        const next = { recordId: saved.id, column: nextColumn, value: saved.values[nextColumn] ?? '' }
        editingRef.current = next
        setEditing(next)
        selectCell(saved.id, nextColumn)
      } else {
        editingRef.current = null
        setEditing(null)
        selectCell(saved?.id ?? current.recordId, current.column)
      }
    } catch {
      // Keep the cell editor open so the user can fix the value.
    } finally {
      committingRef.current = false
    }
  }

  const focusGrid = () => {
    scrollRef.current?.focus({ preventScroll: true })
  }

  const startEdit = (record: DataWorkspaceRow, column: string) => {
    if (busy) return
    if (readOnly) { selectCell(record.id, column); focusGrid(); return }
    const mode = record.id === DRAFT_RECORD_ID ? 'create' : 'update'
    const writable = isDataWorkspaceCellWritable(category, column, idField, mode)
    if (!writable || dataWorkspaceCellKind(category, column, idField, mode, filterFields) === 'image') {
      const selectOnly = () => {
        editingRef.current = null
        setEditing(null)
        selectCell(record.id, column)
        focusGrid()
      }
      if (!editingRef.current) {
        selectCell(record.id, column)
        focusGrid()
        return
      }
      void (async () => {
        await commitEdit()
        if (editingRef.current) return
        selectOnly()
      })()
      return
    }
    selectCell(record.id, column)
    const current = editingRef.current
    if (current?.recordId === record.id && current.column === column) return
    if (current?.recordId === record.id) {
      void commitEdit(column)
      return
    }
    if (current) {
      void (async () => {
        await commitEdit()
        if (editingRef.current) return
        const next = { recordId: record.id, column, value: record.values[column] ?? '' }
        editingRef.current = next
        setEditing(next)
        selectCell(record.id, column)
      })()
      return
    }
    const next = { recordId: record.id, column, value: record.values[column] ?? '' }
    editingRef.current = next
    setEditing(next)
  }

  activateRef.current = startEdit
  commitRef.current = () => commitEdit()
  discardRef.current = () => {
    if (committingRef.current) return
    editingRef.current = null
    setEditing(null)
  }

  const startFill = (record: DataWorkspaceRow, column: string, value: string) => {
    if (busy || readOnly || fillRef.current) return
    if (!isDataWorkspaceFillable(record, category, column, idField)) return
    const originIndex = displayRows.findIndex((item) => item.kind === 'record' && item.record.id === record.id)
    if (originIndex < 0) return
    rememberSelectOption(column, value)
    editingRef.current = null
    setEditing(null)
    selectCell(record.id, column)
    setFill({ originIndex, originId: record.id, column, value, targetIndex: originIndex })
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-[#e5e7eb] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.035)]">
      <div ref={scrollRef} data-workspace-grid tabIndex={-1} className="min-h-0 flex-1 overflow-auto outline-none" onScroll={handleScroll}>
        <table className={`reference-data-table w-full table-fixed border-separate border-spacing-0 text-left text-[13px] text-[#40525b] transition-opacity ${loading ? 'opacity-55' : 'opacity-100'}`} style={{ minWidth: tableMinWidth }}>
          <colgroup>
            {columns.map((column) => <col key={column} style={{ width: dataWorkspaceColumnWidth(column) }} />)}
            <col style={{ width: DATA_WORKSPACE_SYNC_COLUMN_WIDTH }} />
            <col style={{ width: actionWidth }} />
          </colgroup>
          <DataWorkspaceTableHead category={category} columns={columns} idField={idField} columnFilters={columnFilters} sortField={sortField} sortDirection={sortDirection} onOpenFilter={(column, rect) => setOpenFilter((current) => current?.column === column ? null : { column, rect })} />
          <tbody>
            {records.length === 0 ? (
              <DataWorkspaceTableEmptyState loading={loading} colSpan={colSpan} />
            ) : (
              <>
                {topPad > 0 && <tr aria-hidden="true"><td colSpan={colSpan} style={{ height: topPad, padding: 0 }} /></tr>}
                {displayRows.slice(start, end).map((row, offset) => {
                  const index = start + offset
                  if (row.kind === 'group') {
                    return (
                      <DataWorkspaceGroupHeader
                        key={`group:${row.key}`}
                        groupKey={row.key}
                        parts={row.parts}
                        count={row.count}
                        collapsed={collapsedKeys.has(row.key)}
                        colSpan={colSpan}
                        onToggle={() => {
                          setFill(null)
                          setCollapsedKeys((current) => {
                            const next = new Set(current)
                            if (next.has(row.key)) next.delete(row.key)
                            else next.add(row.key)
                            return next
                          })
                        }}
                      />
                    )
                  }
                  const record = row.record
                  return (
                    <DataWorkspaceTableRow
                      key={record.id}
                      readOnly={readOnly}
                      category={category}
                      columns={columns}
                      idField={idField}
                      record={record}
                      filterFields={filterFields}
                      extraOptions={extraOptions}
                      people={people}
                      purchaserLabels={purchaserLabels}
                      editing={editing}
                      rowIndex={index}
                      selection={selection}
                      fillColumn={fill?.column ?? null}
                      fillHighlighted={Boolean(fillRange && index >= fillRange.start && index <= fillRange.end)}
                      saving={savingRecordIds.has(record.id)}
                      needsMaterial={Boolean(needsMaterial)}
                      inputRef={inputRef}
                      onStartEdit={startEdit}
                      onCellPointerDown={onCellPointerDown}
                      onEditValue={(value) => setEditing((current) => current ? { ...current, value } : current)}
                      onCommit={(nextColumn, valueOverride) => { void commitEdit(nextColumn, valueOverride) }}
                      onCancel={() => {
                        if (committingRef.current) return
                        editingRef.current = null
                        setEditing(null)
                      }}
                      onFillPointerDown={startFill}
                      onSaveImages={onSaveImages}
                      onPasteHover={setPasteHover}
                      onError={onError}
                      onDelete={onDelete}
                      onViewHistory={onViewHistory}
                    />
                  )
                })}
                {bottomPad > 0 && <tr aria-hidden="true"><td colSpan={colSpan} style={{ height: bottomPad, padding: 0 }} /></tr>}
              </>
            )}
          </tbody>
        </table>
      </div>
      <DataWorkspaceTableStatus loaded={records.length} total={total} loadingMore={loadingMore} fillCount={fill ? fillCount : null} selectedCount={selectedCount} />
      <DataWorkspaceTableFilter open={openFilter} filterFields={filterFields} columnFilters={columnFilters} sortField={sortField} onColumnFiltersChange={onColumnFiltersChange} onSort={onSort} onClose={() => setOpenFilter(null)} />
    </div>
  )
}
