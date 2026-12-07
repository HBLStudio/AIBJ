import { useEffect, useRef, useState, type ClipboardEvent } from 'react'
import { Trash2 } from 'lucide-react'
import type { ProductionOrderFile } from './ProductionOrderDialog'
import { DataWorkspaceSelectTag } from './DataWorkspaceSelectTag'
import { FieldSelect } from './FieldSelect'
import { ProductionGridAttachmentSlot } from './ProductionGridAttachmentSlot'
import { PersonBadge } from './PersonBadge'
import type { ProductionCreationRole } from '../../shared/production-creation-role'
import { creationGridDisplayColumns, gridColumnId, gridCellValue, requiredGridFields, type GridDisplayColumn, type GridField, type GridRow, type ProductionGridHandler } from './productionOrderGridModel'
import type { ProductionGridIssue } from './productionGridValidation'

type Position = { row: number; column: number }
type FillRange = Position & { endRow: number }
const pinnedColumns = [{ left: 44 }]
const fieldWidths: Record<string, number> = {
  sku: 156, handlerId: 144, orderType: 108, needsCadConfirmation: 160, needsProductImages: 188, needsMold: 144, urgency: 124, orderQuantity: 96, expectedQuantity: 112,
  style: 180, material: 112, importedTotal: 140, supplier: 156, supplierUnitPrice: 112, confirmedLaborFee: 112, supplierNote: 200, gramWeight: 112, castingWeight: 112,
  mabangOrder: 132, salePrice: 96, saleCurrency: 96, customerVersionFee: 108, productionRequirements: 200, quoteDetails: 180, remark: 180,
}
const numericGridFields = new Set<GridField>(['orderQuantity', 'expectedQuantity', 'salePrice', 'customerVersionFee', 'supplierUnitPrice', 'confirmedLaborFee', 'gramWeight', 'castingWeight'])
const numericDraftPattern = /^(?:\d+(?:\.\d*)?|\.\d*)?$/
function focusGridCell(cell: HTMLElement | null | undefined, revealIssue = false) {
  if (!cell) return false
  const control = cell.querySelector<HTMLElement>('input:not([type="hidden"]):not([type="file"]):not(:disabled), textarea:not(:disabled), button[role="combobox"]:not(:disabled)')
    ?? (revealIssue ? cell.querySelector<HTMLElement>('button[data-grid-attachment]:not(:disabled)') : null)
  ;(control ?? cell).focus({ preventScroll: true })
  cell.scrollIntoView({ block: 'nearest', inline: revealIssue ? 'center' : 'nearest' })
  return true
}
type Props = {
  creationRole?: ProductionCreationRole; rows: GridRow[]; busy: boolean; handlers?: readonly ProductionGridHandler[]; handlersLoading?: boolean
  columnOrder?: readonly string[]
  displayColumns?: GridDisplayColumn[]; requiredFields?: ReadonlySet<GridField>; requireProductImage?: boolean; ariaLabel?: string
  rowHeight: number
  focusTarget?: { rowId: string; field: string } | null
  validationRows?: readonly { rowId: string; issues: readonly ProductionGridIssue[] }[]
  onUpdate: (rowId: string, key: GridField, value: string) => void
  onFiles: (rowId: string, slot: ProductionOrderFile['slot'], files: File[]) => void
  onRemoveFile: (rowId: string, index: number) => void
  onDelete: (rowId: string) => void
  onPaste: (event: ClipboardEvent, row: number, column: number) => void
  onFill: (sourceRow: number, endRow: number, column: number) => void
}

export function ProductionOrderGridTable({ creationRole = 'sales', columnOrder, displayColumns, requiredFields = requiredGridFields, requireProductImage = true, ariaLabel = '生产单编辑表格', rows, busy, handlers = [], handlersLoading = false, rowHeight: defaultRowHeight, focusTarget, validationRows, onUpdate, onFiles, onRemoveFile, onDelete, onPaste, onFill }: Props) {
  const [selected, setSelected] = useState<Position>({ row: 0, column: 0 })
  const [preview, setPreview] = useState<FillRange | null>(null)
  const dragging = useRef<FillRange | null>(null)
  const table = useRef<HTMLTableElement>(null)
  const lastFocus = useRef<typeof focusTarget>(null)

  useEffect(() => {
    if (!focusTarget || busy || lastFocus.current === focusTarget) return
    lastFocus.current = focusTarget
    focusGridCell(table.current?.querySelector<HTMLElement>(`[data-grid-row-id="${CSS.escape(focusTarget.rowId)}"][data-grid-field="${CSS.escape(focusTarget.field)}"]`), true)
  }, [busy, focusTarget])

  useEffect(() => {
    const move = (event: PointerEvent) => {
      const range = dragging.current
      if (!range) return
      const cell = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-grid-row]')
      if (!cell || !table.current?.contains(cell) || Number(cell.dataset.gridColumn) !== range.column) return
      range.endRow = Math.max(range.row, Number(cell.dataset.gridRow))
      setPreview({ ...range })
      cell.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    const finish = () => {
      const range = dragging.current
      dragging.current = null; setPreview(null)
      if (range && !busy) onFill(range.row, range.endRow, range.column)
    }
    const cancel = () => { dragging.current = null; setPreview(null) }
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') cancel() }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', key)
    }
  }, [busy, onFill])

  const columns = displayColumns ?? creationGridDisplayColumns(creationRole, columnOrder)
  const gridColumnCount = columns.length
  const invalidFieldsByRow = new Map(validationRows?.map(({ rowId, issues }) => [rowId, new Set(issues.map(({ field }) => field))]))
  const focusCell = (row: number, column: number) => focusGridCell(table.current?.querySelector<HTMLElement>(`[data-grid-row="${row}"][data-grid-column="${column}"]`))
  const cellProps = (row: number, column: number, field: string, invalid: boolean, pinned = false) => ({
    'data-grid-row': row, 'data-grid-column': column, tabIndex: 0,
    'data-grid-row-id': rows[row].rowId, 'data-grid-field': field, 'aria-invalid': invalid || undefined,
    onFocus: () => setSelected({ row, column }),
    onPointerDown: () => setSelected({ row, column }),
    onPaste: (event: ClipboardEvent) => { event.stopPropagation(); onPaste(event, row, column) },
    onKeyDown: (event: React.KeyboardEvent) => {
      if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
      if (event.key === 'Enter' && event.target instanceof HTMLTextAreaElement) return
      if (event.key === 'Enter' && event.target instanceof HTMLButtonElement && event.target.hasAttribute('data-grid-attachment')) return
      if (!event.defaultPrevented && (event.key === 'Enter' || event.key === 'Tab')) {
        let nextRow = row
        let nextColumn = column
        if (event.key === 'Enter') nextRow += 1
        else if (event.shiftKey) nextColumn -= 1
        else nextColumn += 1
        if (event.key === 'Tab' && nextColumn >= gridColumnCount) {
          nextRow += 1
          nextColumn = 0
        }
        if (nextRow < rows.length && nextColumn >= 0 && nextColumn < gridColumnCount && focusCell(nextRow, nextColumn)) event.preventDefault()
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'd' && row > 0 && !busy) {
        event.preventDefault(); onFill(row - 1, row, column)
      }
    },
    style: pinned ? { position: 'sticky' as const, left: pinnedColumns[0]!.left } : undefined,
    className: `relative scroll-mt-9 border-b border-r border-border-subtle p-0 align-middle outline-none ${pinned ? `z-10 ${rows[row].ok ? 'bg-brand-surface' : 'bg-white'}` : ''} ${
      invalid ? 'bg-danger-surface ring-2 ring-inset ring-danger' : preview && preview.column === column && row >= preview.row && row <= preview.endRow ? 'bg-brand-surface ring-1 ring-inset ring-brand' :
      selected.row === row && selected.column === column ? 'ring-1 ring-inset ring-brand' : ''}`,
  })
  const handle = (row: number, column: number, label: string) => selected.row === row && selected.column === column && !busy && !rows[row].ok && (
    <button type="button" aria-label={`向下填充第${row + 1}行${label}`} title="拖住小方块向下填充；双击填充到最后一行"
      className="absolute -bottom-0.5 -right-0.5 z-10 h-3 w-3 cursor-crosshair border-2 border-white bg-brand"
      onPointerDown={(event) => {
        event.preventDefault(); event.stopPropagation()
        dragging.current = { row, column, endRow: row }; setPreview({ ...dragging.current })
      }}
      onDoubleClick={() => onFill(row, rows.length - 1, column)} />
  )

  return <div className="workspace-table-body-scroll-y max-h-[50vh] overflow-auto rounded-lg border border-border" aria-label={ariaLabel}>
    <table ref={table} className="w-full min-w-[1790px] table-fixed border-separate border-spacing-0 text-left text-[12px] text-text">
      <colgroup><col style={{ width: 44 }} />{columns.map((col) => <col key={gridColumnId(col)} style={{ width: 'key' in col ? fieldWidths[col.key] : 160 }} />)}<col style={{ width: 48 }} /></colgroup>
      <thead className="sticky top-0 z-20 bg-surface-muted text-text"><tr>
        <th scope="col" className="sticky left-0 z-20 border-b border-r border-[#dce5e5] bg-surface-muted px-2 py-2">行号</th>
        {columns.map((col, index) => {
          const required = 'key' in col ? requiredFields.has(col.key) : requireProductImage && col.slot === 'productImages'
          const pinned = index === 0 && 'key' in col && col.key === 'sku'
          return <th scope="col" key={gridColumnId(col)} aria-label={`${col.label}${required ? ' *' : ''}`}
            style={pinned ? { position: 'sticky', left: pinnedColumns[0]!.left } : undefined}
            className={`${pinned ? 'z-20' : 'z-10'} ${required ? 'text-danger' : ''} border-b border-r border-[#dce5e5] bg-surface-muted px-2 py-2 font-semibold`}>
            {col.label}{required ? ' *' : ''}
          </th>
        })}
        <th scope="col" className="sticky right-0 z-30 border-b border-[#dce5e5] bg-surface-muted px-2 py-2 shadow-[-1px_0_0_var(--color-border)]">操作</th>
      </tr></thead>
      <tbody>{rows.map((row, index) => {
        const rowHeight = defaultRowHeight
        return <tr key={row.rowId} style={{ height: rowHeight }} className={row.ok ? 'bg-brand-surface' : ''}>
        <td className={`sticky left-0 z-10 border-b border-r border-border-subtle px-3 text-muted ${row.ok ? 'bg-brand-surface' : 'bg-white'}`}>
          {index + 1}
        </td>
        {columns.map((col, column) => {
          const field = gridColumnId(col)
          const invalid = invalidFieldsByRow.get(row.rowId)?.has(field) ?? false
          if ('slot' in col) {
            const items = (row.attachments ?? []).map((item, fileIndex) => ({ ...item, fileIndex })).filter((item) => item.slot === col.slot)
            const props = cellProps(index, column, field, invalid)
            return <td key={col.slot} {...props} aria-label={`第${index + 1}行${col.label}附件单元格`} className={`${props.className} h-10`}
              onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = busy || row.ok ? 'none' : 'copy' }}
              onDrop={(event) => { event.preventDefault(); if (!busy && !row.ok) onFiles(row.rowId, col.slot, Array.from(event.dataTransfer.files)) }}>
              <ProductionGridAttachmentSlot row={index + 1} label={col.label} accept={col.accept} disabled={busy || Boolean(row.ok)} items={items}
                onFiles={(files) => onFiles(row.rowId, col.slot, files)} onRemove={(fileIndex) => onRemoveFile(row.rowId, fileIndex)} />
              {handle(index, column, col.label)}
            </td>
          }
          const props = cellProps(index, column, field, invalid, column === 0 && col.key === 'sku')
          const value = gridCellValue(row, col.key)
          if (col.key === 'handlerId') {
            const renderPerson = (option: { value: string; label: string }) => {
              const person = handlers.find((item) => item.unionId === option.value)
              return person ? <PersonBadge person={person} size="xs" /> : option.value ? (handlersLoading ? '正在加载…' : '所选跟单员不可用') : option.label
            }
            return <td key={col.key} {...props} style={{ ...props.style, width: fieldWidths[col.key] }}>
              <div className="flex h-full items-center px-1"><FieldSelect ariaLabel={'第' + (index + 1) + '行跟单员'} value={value}
                options={handlers.map((person) => ({ value: person.unionId, label: person.name }))} includeEmpty emptyLabel={handlersLoading ? '正在加载…' : '请选择'}
                searchable clipboard disabled={busy || Boolean(row.ok) || handlersLoading} invalid={invalid} size="sm" renderValue={renderPerson} renderOption={renderPerson}
                onChange={(next) => onUpdate(row.rowId, col.key, next)} /></div>
              {handle(index, column, col.label)}
            </td>
          }
          const numeric = numericGridFields.has(col.key)
          const inputProps = {
            'aria-label': `第${index + 1}行${col.key === 'sku' ? ' ' : ''}${col.label}`,
            'aria-invalid': invalid || undefined,
            value, disabled: busy || Boolean(row.ok),
            onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
              const next = event.target.value
              if (numeric && !numericDraftPattern.test(next)) return
              onUpdate(row.rowId, col.key, next)
            },
            className: `block w-full min-w-0 bg-transparent px-2.5 text-[13px] text-ink outline-none placeholder:text-subtle disabled:text-muted ${col.multiline ? 'resize-none overflow-auto py-2 leading-6 focus:bg-white focus:ring-2 focus:ring-inset focus:ring-brand' : 'focus:bg-surface-muted'} ${['orderQuantity', 'expectedQuantity', 'salePrice', 'customerVersionFee', 'supplierUnitPrice', 'confirmedLaborFee', 'gramWeight', 'castingWeight'].includes(col.key) ? 'text-right' : ''}`,
          }
          const beadWorkflow = row.orderType[0] === '串珠款' && (col.key === 'needsCadConfirmation' || col.key === 'needsProductImages')
          return <td key={col.key} {...props} style={{ ...props.style, width: fieldWidths[col.key] }}>
            {col.key === 'needsMold' && row.orderType[0] !== '大货' ? <div aria-label={`第${index + 1}行需要确认版种`} aria-disabled="true" className="flex h-full items-center px-2.5 text-subtle">—</div> : col.options ? <div className="flex h-full items-center px-1">
              <FieldSelect ariaLabel={`第${index + 1}行${col.key === 'sku' ? ' ' : ''}${col.label}`} value={value} options={col.options}
                includeEmpty emptyLabel="请选择" searchable={col.key === 'style' || col.key === 'material'} clipboard
                disabled={busy || Boolean(row.ok) || beadWorkflow} invalid={invalid} size="sm" renderValue={(option) => beadWorkflow ? '不适用' : option.value ? <DataWorkspaceSelectTag value={option.value} /> : option.label}
                onChange={(next) => onUpdate(row.rowId, col.key, next)} />
            </div> : !numeric ? <textarea {...inputProps} rows={1} wrap="soft" title={value}
              style={{ height: rowHeight - 1 }} /> : <input {...inputProps} type={numeric ? 'number' : 'text'} min={numeric ? 0 : undefined} step={numeric ? 'any' : undefined}
              inputMode={numeric ? 'decimal' : undefined} style={{ height: rowHeight - 1 }} />}
            {handle(index, column, col.label)}
          </td>
        })}
        <td className={`sticky right-0 z-[1] h-10 border-b border-border-subtle text-center shadow-[-1px_0_0_var(--color-border)] ${row.ok ? 'bg-brand-surface' : 'bg-white'}`}>
          <button type="button" aria-label={`删除第${index + 1}行`} disabled={busy || row.ok || rows.length <= 1} onClick={() => onDelete(row.rowId)} className="grid size-8 place-items-center text-danger hover:bg-danger-surface disabled:opacity-40"><Trash2 size={14} /></button>
          {row.result && <p title={row.result} className={`absolute right-0 z-20 max-w-48 truncate rounded bg-white px-1 text-left text-[11px] shadow ${row.ok ? 'text-brand' : 'text-danger'}`}>{row.result}</p>}
        </td>
      </tr>})}</tbody>
    </table>
  </div>
}
