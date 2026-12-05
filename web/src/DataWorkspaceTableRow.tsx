import type { PointerEvent, RefObject } from 'react'
import { History, Pencil, Trash2 } from 'lucide-react'
import { SUPPLIER_ROSTER_TABLE, SUPPLIER_ROSTER_NAME_FIELD, referenceColumnDisplayLabel } from '../../shared/reference-config'
import { DATA_WORKSPACE_DUPLICATE_MARK, formatReferenceFieldValue, isDataWorkspaceDuplicateColumn, isReferenceNumericField } from '../../shared/reference-field-types'
import { DataWorkspaceFillHandle } from './DataWorkspaceFillHandle'
import { DataWorkspaceImageCell } from './DataWorkspaceImageCell'
import { DataWorkspaceSelectEditor } from './DataWorkspaceSelectEditor'
import { DataWorkspaceSelectTag } from './DataWorkspaceSelectTag'
import { EXCHANGE_RATE_CATEGORY } from '../../shared/exchange-rate-workspace'
import {
  adjacentWritableDataColumn,
  dataWorkspaceCellKind,
  isDraftDataRecord,
  syncStatusLabel,
  type DataWorkspaceRow,
} from './dataWorkspaceRecords'
import { isDataWorkspaceFillable } from './dataWorkspaceFill'
import { dataWorkspaceCellImages, type DataWorkspaceImagePlanOk } from './dataWorkspaceImages'
import type { ReferenceTableFilterField } from './ReferenceTableFilters'
import { PersonBadge } from './PersonBadge'
import { DataWorkspacePersonEditor } from './DataWorkspacePersonEditor'
import { purchaserLabel, type PurchaserPerson } from './usePurchaserPeople'
import type { SelectionBounds } from './dataWorkspaceSelection'
import { HighlightedText } from './SearchHighlight'

function cellPointerIgnored(target: EventTarget | null) {
  return target instanceof Element && Boolean(target.closest('button, input, textarea, a'))
}

function cellText(record: DataWorkspaceRow, column: string) {
  return formatReferenceFieldValue(column, record.values[column])
}

export function DataWorkspaceTableRow({
  readOnly = false,
  category,
  columns,
  idField,
  record,
  filterFields,
  extraOptions,
  people = [],
  purchaserLabels = {},
  editing,
  rowIndex,
  selection,
  fillColumn,
  fillHighlighted,
  saving,
  needsMaterial,
  inputRef,
  onStartEdit,
  onCellPointerDown,
  onEditValue,
  onCommit,
  onCancel,
  onFillPointerDown,
  onSaveImages,
  onPasteHover,
  onError,
  onDelete,
  onViewHistory,
}: {
  readOnly?: boolean
  category: string
  columns: string[]
  idField: string
  record: DataWorkspaceRow
  filterFields: Array<Pick<ReferenceTableFilterField, 'label' | 'type' | 'options'>>
  extraOptions: Record<string, string[]>
  people?: PurchaserPerson[]
  purchaserLabels?: Record<string, string>
  editing: { recordId: string; column: string; value: string } | null
  rowIndex: number
  selection: SelectionBounds | null
  fillColumn: string | null
  fillHighlighted: boolean
  saving: boolean
  needsMaterial: boolean
  inputRef: RefObject<HTMLInputElement | HTMLTextAreaElement | null>
  onStartEdit: (record: DataWorkspaceRow, column: string) => void
  onCellPointerDown: (record: DataWorkspaceRow, column: string, event: PointerEvent<HTMLElement>) => void
  onEditValue: (value: string) => void
  onCommit: (nextColumn?: string | null, valueOverride?: string) => void
  onCancel: () => void
  onFillPointerDown: (record: DataWorkspaceRow, column: string, value: string) => void
  onSaveImages: (record: DataWorkspaceRow, column: string, plan: DataWorkspaceImagePlanOk) => Promise<DataWorkspaceRow | null>
  onPasteHover: (recordId: string, column: string, active: boolean) => void
  onError: (message: string) => void
  onDelete: (record: DataWorkspaceRow) => void
  onViewHistory: (record: DataWorkspaceRow) => void
}) {
  const status = syncStatusLabel(record)
  const mode = isDraftDataRecord(record) ? 'create' : 'update'
  const rowActive = editing?.recordId === record.id || Boolean(
    selection && rowIndex >= selection.rowStart && rowIndex <= selection.rowEnd,
  )
  const singleSelection = Boolean(selection && selection.rowStart === selection.rowEnd && selection.colStart === selection.colEnd)
  const selectOptions = (column: string) => {
    const field = filterFields.find((item) => item.label === column)
    const current = formatReferenceFieldValue(column, record.values[column]).trim()
    return [...new Set([...(field?.options ?? []), ...(extraOptions[column] ?? []), ...(current ? [current] : [])])]
  }

  return (
    <tr className={`group h-10 ${isDraftDataRecord(record) ? 'bg-[#f7fbf8]' : ''} ${saving ? 'opacity-70' : ''} ${rowActive ? 'relative z-[2]' : ''}`}>
      {columns.map((column, columnIndex) => {
        const label = referenceColumnDisplayLabel(category, column)
        const sticky = column === idField
        const images = dataWorkspaceCellImages(record, column)
        const kind = dataWorkspaceCellKind(category, column, idField, mode, filterFields)
        const writable = !readOnly && kind !== 'readonly'
        const isEditing = editing?.recordId === record.id && editing.column === column
        const inRange = Boolean(
          selection
          && rowIndex >= selection.rowStart
          && rowIndex <= selection.rowEnd
          && columnIndex >= selection.colStart
          && columnIndex <= selection.colEnd,
        )
        const isOrigin = Boolean(selection && rowIndex === selection.rowStart && columnIndex === selection.colStart)
        const fillable = isDataWorkspaceFillable(record, category, column, idField)
        const showHandle = !readOnly && fillable && singleSelection && (isOrigin || isEditing)
        const inFill = fillHighlighted && fillColumn === column
        const tinted = inFill || (inRange && !isOrigin)
        const selectValue = formatReferenceFieldValue(column, record.values[column])
        const display = kind === 'image'
          ? ''
          : column === idField && isDraftDataRecord(record)
            ? '保存后自动生成'
            : kind === 'select'
              ? selectValue
              : cellText(record, column)
        const placeholder = needsMaterial && column === '金属材质' && isDraftDataRecord(record) ? '必填，用于生成 ID' : undefined
        const duplicateMarked = isDataWorkspaceDuplicateColumn(column) && display === DATA_WORKSPACE_DUPLICATE_MARK
        const title = images[0]?.name
          ?? (duplicateMarked ? '根据所选列组合，该行与其他行重复' : undefined)
          ?? (writable && kind !== 'image' ? `点击编辑${label}` : (display || undefined))
        return (
          <td
            key={column}
            title={title}
            data-workspace-cell
            data-record-id={record.id}
            data-column={column}
            aria-selected={inRange || undefined}
            onPointerDown={(event) => {
              if (cellPointerIgnored(event.target)) return
              onCellPointerDown(record, column, event)
            }}
            className={`relative min-w-0 border-b border-r border-[#e6ecec] px-0 py-0 ${sticky ? `sticky left-0 z-[1] font-medium text-[#2a3c45] ${tinted ? 'bg-[#e8f6f1]' : 'bg-white group-hover:bg-[#f7fbf8]'}` : ''} ${writable && kind === 'select' ? 'cursor-pointer' : ''} ${writable && kind !== 'image' && kind !== 'select' ? 'cursor-text' : ''} ${!sticky && tinted ? 'bg-[#e8f6f1]' : ''} ${isOrigin ? 'z-[2]' : ''} ${showHandle ? 'z-[3]' : ''}`}
          >
            {kind === 'image' ? (
              <DataWorkspaceImageCell
                column={column}
                images={images}
                disabled={saving}
                readOnly={readOnly}
                selected={isOrigin}
                onSave={(plan) => { void onSaveImages(record, column, plan) }}
                onError={onError}
                onPasteHover={(active) => onPasteHover(record.id, column, active)}
              />
            ) : isEditing && kind === 'person' ? (
              <DataWorkspacePersonEditor column={column} value={editing.value} people={people} labels={purchaserLabels}
                disabled={saving} onCommit={(value) => onCommit(undefined, value)} onCancel={onCancel} />
            ) : isEditing && kind === 'select' ? (
              <DataWorkspaceSelectEditor
                column={column}
                value={editing.value}
                options={selectOptions(column)}
                disabled={saving}
                placeholder={placeholder}
                inputRef={inputRef}
                onCommit={(value) => onCommit(undefined, value)}
                onCancel={onCancel}
                onTab={(shift, value) => {
                  const next = adjacentWritableDataColumn(category, columns, idField, column, mode, shift ? -1 : 1)
                  onCommit(next, value)
                }}
              />
            ) : isEditing ? (
              <textarea
                ref={(node) => { inputRef.current = node }}
                aria-label={`编辑${label}`}
                value={editing.value}
                rows={1}
                inputMode={kind === 'number' || isReferenceNumericField(column) ? 'decimal' : undefined}
                autoComplete="off"
                disabled={saving}
                onChange={(event) => onEditValue(event.target.value)}
                onBlur={() => onCommit()}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.preventDefault()
                    onCancel()
                    return
                  }
                  if (event.key === 'Enter' && (kind === 'number' || isReferenceNumericField(column) || event.ctrlKey || event.metaKey)) {
                    event.preventDefault()
                    onCommit()
                    return
                  }
                  if (event.key === 'Tab') {
                    event.preventDefault()
                    const next = adjacentWritableDataColumn(category, columns, idField, column, mode, event.shiftKey ? -1 : 1)
                    onCommit(next)
                  }
                }}
                placeholder={placeholder}
                className={`h-10 w-full min-w-0 bg-white px-2.5 text-sm text-[#2a3c45] outline-none ring-2 ring-inset ring-[#087f68] ${kind === 'number' ? 'text-right' : ''}`}
              />
            ) : (
              <div
                tabIndex={writable ? 0 : undefined}
                role={writable ? 'button' : undefined}
                aria-label={writable ? `编辑${label}` : undefined}
                onKeyDown={(event) => {
                  if (!writable || (event.key !== 'Enter' && event.key !== ' ')) return
                  event.preventDefault()
                  onStartEdit(record, column)
                }}
                className={`flex min-h-10 min-w-0 items-center px-2.5 py-1 ${column === idField && isDraftDataRecord(record) ? 'font-normal text-[#607078]' : ''} ${kind === 'number' ? 'justify-end text-right' : ''} ${isDataWorkspaceDuplicateColumn(column) ? 'justify-center' : ''} ${writable ? 'outline-none hover:bg-[#eef8f5] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#087f68]' : ''} ${isOrigin ? 'ring-2 ring-inset ring-[#087f68]' : ''}`}
              >
                {kind === 'person' && selectValue
                  ? <PersonBadge person={{ unionId: selectValue, name: purchaserLabel(people, purchaserLabels, selectValue) || selectValue }} size="xs" highlightField={column} />
                  : kind === 'select' && selectValue
                  ? <DataWorkspaceSelectTag value={selectValue} highlightField={column} />
                  : kind === 'select' && placeholder
                    ? <span className="truncate text-[#607078]">{placeholder}</span>
                    : duplicateMarked
                      ? <span className="font-semibold text-[#c2410c]">{DATA_WORKSPACE_DUPLICATE_MARK}</span>
                      : isDraftDataRecord(record) && column === idField
                        ? display
                        : display ? <HighlightedText text={display} field={column} /> : display}
              </div>
            )}
            {showHandle && (
              <DataWorkspaceFillHandle
                column={label}
                disabled={saving}
                onPointerDown={() => onFillPointerDown(record, column, isEditing && editing ? editing.value : record.values[column] ?? '')}
              />
            )}
          </td>
        )
      })}
      {category !== SUPPLIER_ROSTER_TABLE && <td className="whitespace-nowrap border-b border-r border-[#e6ecec] px-2.5 py-1 text-xs" title={record.lastSyncError ?? undefined}>
        {isDraftDataRecord(record)
          ? <span className="text-[#607078]">未保存</span>
          : status ? <span className={record.lastSyncError ? 'text-[#a94a36]' : 'text-[#825e2d]'}>{status}</span> : <span className="text-[#607078]">已同步</span>}
      </td>}
      <td className="sticky right-0 z-[1] whitespace-nowrap border-b border-[#e6ecec] bg-white px-2 py-1 group-hover:bg-[#f7fbf8]">
        <div className="flex items-center justify-end gap-1">
          {!readOnly && category === SUPPLIER_ROSTER_TABLE && (
            <button type="button" aria-label={`修改供应商 ${record.values[SUPPLIER_ROSTER_NAME_FIELD] || ''}`} title="修改供应商（也可直接点击名称或采购员）" disabled={saving} className="grid size-7 place-items-center text-[#087f68] disabled:opacity-50" onClick={() => onStartEdit(record, SUPPLIER_ROSTER_NAME_FIELD)}>
              <Pencil size={14} />
            </button>
          )}
          {!isDraftDataRecord(record) && (
            <button
              type="button"
              aria-label={`查看 ${record.values[idField] || record.businessId || '参考记录'} 的修改日志`}
              title="修改日志"
              className="grid size-7 place-items-center text-[#61727b] hover:text-[#087f68]"
              onClick={() => onViewHistory(record)}
            >
              <History size={14} />
            </button>
          )}
          {!readOnly && category !== EXCHANGE_RATE_CATEGORY && <button type="button" aria-label={`删除 ${record.values[idField] || record.businessId || '参考记录'}`} className="grid size-7 place-items-center text-[#a94a36] hover:text-[#8b3d29]" onClick={() => onDelete(record)}>
            <Trash2 size={14} />
          </button>}
        </div>
      </td>
    </tr>
  )
}
