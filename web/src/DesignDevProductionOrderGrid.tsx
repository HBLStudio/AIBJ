import { useEffect, useRef, useState, type ClipboardEvent } from 'react'
import { ChevronDown, Plus, Trash2 } from 'lucide-react'
import type { ExcelProductionOrderOrigin } from '../../shared/labor-actions'
import type { ImportedDesignDevOrder } from './designDevImport'
import type { DraftImage } from './quoteImport'
import { MAX_DESIGN_DEV_IMPORT_ORDERS, MAX_DESIGN_DEV_ORDER_IMAGES } from './designDevImportCore'
import { UiButton } from './UiButton'
import { DataWorkspaceSelectTag } from './DataWorkspaceSelectTag'
import { STYLE_OPTIONS } from './quoteImport'
import { designDevProductionOrderOrigin } from './designDevProductionOrderOrigin'
import { clipboardImageFilesByCell, parseClipboardHtmlTable } from './clipboardImageGrid'

type ImageSlot = 'images' | 'packagingImages' | 'cadImages'
const blankOrder = (origin: ExcelProductionOrderOrigin): ImportedDesignDevOrder => ({
  id: crypto.randomUUID(), origin, sku: '', style: '', productionRequirements: '', supplier: '', orderQuantity: '', unitPrice: '', remark: '', gramWeight: '', castingWeight: '',
  images: [], packagingImages: [], cadImages: [], sourceLabel: '表格填写',
})
const textColumns = [
  { key: 'sku', label: 'SKU', aliases: ['sku'], width: 160 },
  { key: 'style', label: '款式', aliases: ['款式'], width: 160 },
  { key: 'productionRequirements', label: '生产要求', aliases: ['生产要求'], width: 230 },
  { key: 'supplier', label: '供应商', aliases: ['供应商'], width: 160 },
  { key: 'orderQuantity', label: '数量', aliases: ['数量', '下单数量'], width: 100 },
  { key: 'unitPrice', label: '单价/确认工费', aliases: ['单价', '确认工费'], width: 130 },
  { key: 'gramWeight', label: '克重', aliases: ['克重'], width: 100 },
  { key: 'castingWeight', label: '倒模重量', aliases: ['倒模重量'], width: 110 },
  { key: 'remark', label: '备注', aliases: ['备注', '供应商备注'], width: 180 },
] as const
const imageColumns: { key: ImageSlot; label: string }[] = [
  { key: 'images', label: '产品图片' }, { key: 'packagingImages', label: '包装图片' }, { key: 'cadImages', label: 'CAD图纸' },
]

function parseClipboard(text: string) {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter((line, index, all) => line || index < all.length - 1).map((line) => line.split('\t'))
}

export function DesignDevProductionOrderGrid({ allowedOrigins, roleCodes, onSubmit, onCancel, disabled = false }: { allowedOrigins: ExcelProductionOrderOrigin[]; roleCodes: string[]; onSubmit: (orders: ImportedDesignDevOrder[]) => void; onCancel: () => void; disabled?: boolean }) {
  const origin = designDevProductionOrderOrigin(roleCodes, allowedOrigins)
  const [orders, setOrders] = useState<ImportedDesignDevOrder[]>(() => [blankOrder(origin)])
  const [error, setError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const targetRef = useRef<{ row: number; slot: ImageSlot } | null>(null)
  const ordersRef = useRef(orders)
  ordersRef.current = orders
  useEffect(() => () => ordersRef.current.forEach((order) => [...order.images, ...order.packagingImages, ...order.cadImages].forEach((image) => { if (image.url.startsWith('blob:')) URL.revokeObjectURL(image.url) })), [])
  const addImages = (rowIndex: number, slot: ImageSlot, files: File[]) => {
    const accepted = files.filter((file) => file.type.startsWith('image/'))
    if (accepted.length !== files.length) setError('图片列只接受图片文件。')
    const existingCount = ordersRef.current[rowIndex]?.[slot].length ?? 0
    const drafts: DraftImage[] = accepted.slice(0, Math.max(0, MAX_DESIGN_DEV_ORDER_IMAGES - existingCount)).map((file) => ({ id: crypto.randomUUID(), name: file.name, url: URL.createObjectURL(file), file }))
    setOrders((current) => current.map((order, index) => index === rowIndex ? { ...order, [slot]: [...order[slot], ...drafts] } : order))
  }
  const paste = (event: ClipboardEvent<HTMLDivElement>) => {
    const imageCell = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>('[data-image-cell]') : null
    const html = event.clipboardData.getData('text/html')
    const htmlTable = parseClipboardHtmlTable(html)
    const text = event.clipboardData.getData('text/plain')
    const htmlCells = htmlTable?.cells ?? []
    const sourceRows = htmlCells.length || (text ? parseClipboard(text).length : 1)
    const sourceColumns = htmlCells.reduce((max, row) => Math.max(max, row.length), 0) || (text ? parseClipboard(text)[0]?.length ?? 1 : 1)
    const imageGrid = clipboardImageFilesByCell(event.clipboardData, htmlTable, sourceRows, sourceColumns)
    if (imageCell) {
      const slots = imageColumns.filter((column) => origin === 'design_dev' || column.key !== 'packagingImages')
      const targetSlotOffset = Math.max(0, slots.findIndex((column) => column.key === imageCell.dataset.slot))
      const filesByRow = imageGrid.map((row) => {
        const mapped = slots.map(() => [] as File[])
        row.forEach((rowFiles, sourceColumn) => {
          const targetSlot = targetSlotOffset + sourceColumn
          if (targetSlot >= 0 && targetSlot < mapped.length) mapped[targetSlot]!.push(...rowFiles)
        })
        return mapped
      })
      const files = filesByRow.flat(2)
      if (files.length) {
        event.preventDefault()
        const startRow = Number(imageCell.dataset.row)
        setOrders((current) => {
          const expanded = [...current]
          while (expanded.length < startRow + filesByRow.length) expanded.push(blankOrder(origin))
          return expanded.map((order, rowIndex) => {
          const rowSlots = filesByRow[rowIndex - startRow] ?? []
          if (rowIndex < startRow) return order
          let next = order
          rowSlots.forEach((rowFiles, slotIndex) => {
            const targetSlot = slots[slotIndex]?.key
            if (!targetSlot || !rowFiles.length) return
            const existing = next[targetSlot].length
            const drafts: DraftImage[] = rowFiles.slice(0, Math.max(0, MAX_DESIGN_DEV_ORDER_IMAGES - existing)).map((file) => ({ id: crypto.randomUUID(), name: file.name, url: URL.createObjectURL(file), file }))
            if (drafts.length) next = { ...next, [targetSlot]: [...next[targetSlot], ...drafts] }
          })
          return next
          })
        })
        return
      }
    }
    const cells = htmlTable?.cells ?? (text ? parseClipboard(text) : [])
    if (!cells.length || (cells.length === 1 && cells[0].length === 1)) return
    event.preventDefault()
    const cell = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>('[data-grid-cell]') : null
    const start = Number(cell?.dataset.gridCell ?? 0), startRow = Math.floor(start / textColumns.length), startColumn = start % textColumns.length
    let data = cells
    const headers = cells[0].map((value) => textColumns.findIndex((column) => (column.aliases as readonly string[]).includes(value.trim())))
    const withHeaders = headers.length > 1 && headers.every((column) => column >= 0) && new Set(headers).size === headers.length
    if (withHeaders) data = cells.slice(1)
    if (startRow + data.length > MAX_DESIGN_DEV_IMPORT_ORDERS || data.some((row) => !withHeaders && startColumn + row.length > textColumns.length)) { setError(`粘贴范围超出表格上限（${MAX_DESIGN_DEV_IMPORT_ORDERS} 行），请调整后重试。`); return }
    setOrders((current) => {
      const next = [...current]
      while (next.length < startRow + data.length) next.push(blankOrder(origin))
      data.forEach((row, rowOffset) => row.forEach((value, colOffset) => {
        const colIndex = withHeaders ? headers[colOffset] : startColumn + colOffset
        const column = textColumns[colIndex]
        if (column) next[startRow + rowOffset] = { ...next[startRow + rowOffset], [column.key]: value }
      }))
      return next
    })
    setError('')
  }
  const update = (index: number, key: (typeof textColumns)[number]['key'], value: string) => setOrders((current) => current.map((order, row) => row === index ? { ...order, [key]: value } : order))
  const removeImage = (row: number, slot: ImageSlot, imageId: string) => {
    const image = ordersRef.current[row]?.[slot].find((item) => item.id === imageId)
    if (image?.url.startsWith('blob:')) URL.revokeObjectURL(image.url)
    setOrders((current) => current.map((order, index) => index !== row ? order : { ...order, [slot]: order[slot].filter((item) => item.id !== imageId) }))
  }
  const submit = () => {
    const invalid = orders.findIndex((order) => !order.sku.trim() || (origin === 'design_dev' && !order.images.length && !order.packagingImages.length))
    if (invalid >= 0) { setError(origin === 'design_dev' ? `第 ${invalid + 1} 行请填写 SKU，并添加产品图或包装图。` : `第 ${invalid + 1} 行请填写 SKU。`); return }
    onSubmit(orders)
  }
  return <div onPaste={paste} className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden p-5">
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <UiButton icon={Plus} disabled={disabled || orders.length >= MAX_DESIGN_DEV_IMPORT_ORDERS} onClick={() => setOrders((current) => [...current, blankOrder(origin)])}>添加行</UiButton>
      <span className="text-xs text-muted">共 {orders.length} 行 / 最多 {MAX_DESIGN_DEV_IMPORT_ORDERS} 行</span>
      <span className="ml-auto text-xs text-muted">选中单元格后可粘贴 Excel 区域；图片单元格可 Ctrl+V 粘贴图片。</span>
    </div>
    {error && <p role="alert" className="rounded bg-danger-surface p-2 text-sm text-danger">{error}</p>}
    <div className="min-h-0 flex-1 overflow-auto rounded-lg border border-border">
      <table className="w-full min-w-[1900px] table-fixed border-separate border-spacing-0 text-left text-xs text-[#40525b]">
        <colgroup><col style={{ width: 44 }} />{textColumns.map((column) => <col key={column.key} style={{ width: column.width }} />)}{imageColumns.map((column) => <col key={column.key} style={{ width: 150 }} />)}<col style={{ width: 54 }} /></colgroup>
        <thead className="sticky top-0 z-10 bg-[#f4f7f7]"><tr>{['行号', ...textColumns.map((column) => column.label), ...imageColumns.map((column) => column.label), '操作'].map((label) => <th key={label} className={`border-b border-r border-[#dce5e5] bg-[#f4f7f7] px-2 py-2 font-semibold ${label === '操作' ? 'sticky right-0 z-20 shadow-[-1px_0_0_#dce5e6]' : ''}`}>{label}</th>)}</tr></thead>
        <tbody>{orders.map((order, row) => <tr key={order.id}>
          <td className="border-b border-r border-[#e6ecec] px-3">{row + 1}</td>
          {textColumns.map((column, col) => <td key={column.key} data-grid-cell={row * textColumns.length + col} className="border-b border-r border-[#e6ecec] p-0">{column.key === 'style' ? <div className="relative flex h-10 items-center px-2"><DataWorkspaceSelectTag value={order.style || '请选择'} /><select aria-label={`第${row + 1}行${column.label}`} value={order.style} onChange={(event) => update(row, 'style', event.target.value)} className="absolute inset-0 h-full w-full cursor-pointer opacity-0"><option value="">请选择</option>{STYLE_OPTIONS.map((style) => <option key={style}>{style}</option>)}</select><ChevronDown size={13} className="pointer-events-none absolute right-2 text-[#607078]" /></div> : <input aria-label={`第${row + 1}行${column.label}`} value={order[column.key]} onChange={(event) => update(row, column.key, event.target.value)} className="h-10 w-full bg-transparent px-2 outline-none focus:bg-[#f7fbf8]" />}</td>)}
          {imageColumns.filter((column) => origin === 'design_dev' || column.key !== 'packagingImages').map((column) => <td key={column.key} data-image-cell data-row={row} data-slot={column.key} tabIndex={0} aria-label={`第${row + 1}行${column.label}，点击后可粘贴图片`} className="border-b border-r border-[#e6ecec] p-1"><div className="flex h-10 items-center gap-1 overflow-x-auto">{order[column.key].map((image) => <span key={image.id} className="relative size-8 shrink-0"><img src={image.url} alt={image.name} title={image.name} className="size-full rounded border border-border object-cover" /><button type="button" aria-label={`删除${image.name}`} onClick={() => removeImage(row, column.key, image.id)} className="absolute -right-1 -top-1 rounded-full bg-white text-danger">×</button></span>)}<button type="button" aria-label={`第${row + 1}行添加${column.label}`} onClick={() => { targetRef.current = { row, slot: column.key }; fileRef.current?.click() }} className="grid size-7 shrink-0 place-items-center rounded border border-dashed border-border-strong text-brand"><Plus size={14} /></button></div></td>)}
          <td className="sticky right-0 z-[1] border-b border-[#e6ecec] bg-white text-center shadow-[-1px_0_0_#dce5e6]"><button type="button" aria-label={`删除第${row + 1}行`} disabled={orders.length === 1} onClick={() => setOrders((current) => current.filter((_, index) => index !== row))} className="grid size-8 place-items-center text-danger disabled:opacity-40"><Trash2 size={14} /></button></td>
        </tr>)}</tbody>
      </table>
      <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" onChange={(event) => { const target = targetRef.current; if (target) addImages(target.row, target.slot, Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = '' }} />
    </div>
    <div className="flex justify-end gap-2 border-t border-border pt-3"><UiButton disabled={disabled} onClick={onCancel}>取消</UiButton><UiButton variant="primary" disabled={disabled} onClick={submit}>提交生产单</UiButton></div>
  </div>
}
