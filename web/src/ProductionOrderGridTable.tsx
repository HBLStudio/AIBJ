import { useEffect, useRef, useState, type ClipboardEvent } from 'react'
import { ChevronDown, Trash2 } from 'lucide-react'
import type { ProductionOrderFile } from './ProductionOrderDialog'
import { DataWorkspaceSelectTag } from './DataWorkspaceSelectTag'
import { ProductionGridAttachmentSlot } from './ProductionGridAttachmentSlot'
import { gridAttachmentColumns, gridCellValue, orderedGridColumns, requiredGridFields, type GridField, type GridRow } from './productionOrderGridModel'

type Position = { row: number; column: number }
type FillRange = Position & { endRow: number }
const pinnedColumns = [{ left: 44 }]
const fieldWidths: Record<string, number> = {
  sku: 156, orderType: 108, urgency: 124, orderQuantity: 96, expectedQuantity: 112,
  style: 180, material: 112,
  mabangOrder: 132, salePrice: 96, customerVersionFee: 108, productionRequirements: 200, quoteDetails: 180, remark: 180,
}
type Props = {
  rows: GridRow[]; busy: boolean
  rowHeight: number
  columnOrder: string[]
  onUpdate: (rowId: string, key: GridField, value: string) => void
  onFiles: (rowId: string, slot: ProductionOrderFile['slot'], files: File[]) => void
  onRemoveFile: (rowId: string, index: number) => void
  onDelete: (rowId: string) => void
  onPaste: (event: ClipboardEvent, row: number, column: number) => void
  onFill: (sourceRow: number, endRow: number, column: number) => void
}

export function ProductionOrderGridTable({ rows, busy, rowHeight: defaultRowHeight, columnOrder, onUpdate, onFiles, onRemoveFile, onDelete, onPaste, onFill }: Props) {
  const [selected, setSelected] = useState<Position>({ row: 0, column: 0 })
  const [preview, setPreview] = useState<FillRange | null>(null)
  const dragging = useRef<FillRange | null>(null)
  const table = useRef<HTMLTableElement>(null)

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

  const columns = orderedGridColumns(columnOrder)
  const cellProps = (row: number, column: number, pinned = false) => ({
    'data-grid-row': row, 'data-grid-column': column, tabIndex: 0,
    onFocus: () => setSelected({ row, column }),
    onPointerDown: () => setSelected({ row, column }),
    onPaste: (event: ClipboardEvent) => { event.stopPropagation(); onPaste(event, row, column) },
    onKeyDown: (event: React.KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'd' && row > 0 && !busy) {
        event.preventDefault(); onFill(row - 1, row, column)
      }
    },
    style: pinned ? { position: 'sticky' as const, left: pinnedColumns[0]!.left } : undefined,
    className: `relative border-b border-r border-[#e6ecec] p-0 align-middle outline-none ${pinned ? `z-10 ${rows[row].ok ? 'bg-[#f1faf6]' : 'bg-white'}` : ''} ${
      preview && preview.column === column && row >= preview.row && row <= preview.endRow ? 'bg-[#e8f8f1] ring-1 ring-inset ring-brand' :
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

  return <div className="workspace-table-body-scroll-y max-h-[50vh] overflow-auto rounded-lg border border-border" aria-label="生产单编辑表格">
    <table ref={table} className="w-full min-w-[1770px] table-fixed border-separate border-spacing-0 text-left text-[12px] text-[#40525b]">
      <colgroup><col style={{ width: 44 }} />{columns.map((col) => <col key={col.key} style={{ width: fieldWidths[col.key] }} />)}
        <col style={{ width: 80 }} /><col style={{ width: 80 }} /><col style={{ width: 160 }} /><col style={{ width: 48 }} /></colgroup>
      <thead className="sticky top-0 z-20 bg-[#f5f8f8] text-[#52645c]"><tr>
        <th scope="col" className="sticky left-0 z-20 border-b border-r border-[#dce5e5] bg-[#f4f7f7] px-2 py-2">行号</th>
        {columns.map((col) => <th scope="col" key={col.key} aria-label={`${col.label}${requiredGridFields.has(col.key) ? ' *' : ''}`}
          style={col.key === 'sku' ? { position: 'sticky', left: pinnedColumns[0]!.left } : undefined}
          className={`${col.key === 'sku' ? 'z-20' : 'z-10'} ${requiredGridFields.has(col.key) ? 'text-danger' : ''} border-b border-r border-[#dce5e5] bg-[#f4f7f7] px-2 py-2 font-semibold`}>
          {col.label}{requiredGridFields.has(col.key) ? ' *' : ''}
        </th>)}
        {gridAttachmentColumns.map((col) => <th scope="col" key={col.slot} className={`${col.slot === 'productImages' ? 'text-danger' : ''} border-b border-r border-[#dce5e5] bg-[#f4f7f7] px-2 py-2 font-semibold`}>{col.label}{col.slot === 'productImages' ? ' *' : ''}</th>)}
        <th scope="col" className="sticky right-0 z-30 border-b border-[#dce5e5] bg-[#f4f7f7] px-2 py-2 shadow-[-1px_0_0_#dce5e6]">操作</th>
      </tr></thead>
      <tbody>{rows.map((row, index) => {
        const rowHeight = defaultRowHeight
        return <tr key={row.rowId} style={{ height: rowHeight }} className={row.ok ? 'bg-[#f1faf6]' : ''}>
        <td className={`sticky left-0 z-10 border-b border-r border-[#e6ecec] px-3 text-[#607078] ${row.ok ? 'bg-[#f1faf6]' : 'bg-white'}`}>
          {index + 1}
        </td>
        {columns.map((col, column) => {
          const props = cellProps(index, column, col.key === 'sku')
          const value = gridCellValue(row, col.key)
          const inputProps = {
            'aria-label': `第${index + 1}行${col.key === 'sku' ? ' ' : ''}${col.label}`,
            value, disabled: busy || Boolean(row.ok),
            onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => onUpdate(row.rowId, col.key, event.target.value),
            className: `block w-full min-w-0 bg-transparent px-2.5 text-[13px] text-[#2a3c45] outline-none placeholder:text-[#9aa7a8] disabled:text-[#607078] ${col.multiline ? 'resize-none overflow-auto py-2 leading-6 focus:bg-white focus:ring-2 focus:ring-inset focus:ring-[#087f68]' : 'focus:bg-[#f7fbf8]'} ${['orderQuantity', 'expectedQuantity', 'salePrice', 'customerVersionFee'].includes(col.key) ? 'text-right' : ''}`,
          }
          return <td key={col.key} {...props} style={{ ...props.style, width: fieldWidths[col.key] }}>
            {col.options ? <div className="relative flex h-full items-center px-2.5">
              {value ? <DataWorkspaceSelectTag value={value} /> : <span className="text-[#829095]">请选择</span>}
              <select {...inputProps} className="absolute inset-0 h-full w-full cursor-pointer opacity-0"><option value="">请选择</option>{col.options.map((option) => <option key={option}>{option}</option>)}</select>
              <ChevronDown size={13} className="pointer-events-none absolute right-2 text-[#607078]" />
            </div> : col.multiline ? <textarea {...inputProps} rows={1} wrap="soft" title={value}
              style={{ height: rowHeight - 1 }} /> : <input {...inputProps} style={{ height: rowHeight - 1 }} />}
            {handle(index, column, col.label)}
          </td>
        })}
        {gridAttachmentColumns.map((col, attachmentIndex) => {
          const column = columns.length + attachmentIndex
          const items = (row.attachments ?? []).map((item, fileIndex) => ({ ...item, fileIndex })).filter((item) => item.slot === col.slot)
          const props = cellProps(index, column)
          return <td key={col.slot} {...props} aria-label={`第${index + 1}行${col.label}附件单元格`} className={`${props.className} h-10`}
            onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = busy || row.ok ? 'none' : 'copy' }}
            onDrop={(event) => { event.preventDefault(); if (!busy && !row.ok) onFiles(row.rowId, col.slot, Array.from(event.dataTransfer.files)) }}>
            <ProductionGridAttachmentSlot row={index + 1} label={col.label} accept={col.accept} disabled={busy || Boolean(row.ok)} items={items}
              onFiles={(files) => onFiles(row.rowId, col.slot, files)} onRemove={(fileIndex) => onRemoveFile(row.rowId, fileIndex)} />
            {handle(index, column, col.label)}
          </td>
        })}
        <td className={`sticky right-0 z-[1] h-10 border-b border-[#e6ecec] text-center shadow-[-1px_0_0_#dce5e6] ${row.ok ? 'bg-[#f1faf6]' : 'bg-white'}`}>
          <button type="button" aria-label={`删除第${index + 1}行`} disabled={busy || row.ok || rows.length <= 1} onClick={() => onDelete(row.rowId)} className="grid size-8 place-items-center text-danger hover:bg-danger-surface disabled:opacity-40"><Trash2 size={14} /></button>
          {row.result && <p title={row.result} className={`absolute right-0 z-20 max-w-48 truncate rounded bg-white px-1 text-left text-[11px] shadow ${row.ok ? 'text-brand' : 'text-danger'}`}>{row.result}</p>}
        </td>
      </tr>})}</tbody>
    </table>
  </div>
}
