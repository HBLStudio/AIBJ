import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { AlignLeft, CalendarDays, CircleDot, Columns3, Eye, EyeOff, GitBranch, GripVertical, Hash, Image as ImageIcon, RotateCcw, Search, UserRound } from 'lucide-react'
import { formatDecimalText, formatMoneyNumber, parseDecimal } from '../../shared/decimal'
import { WORKSPACE_COLUMN_HEADER_CHROME, WORKSPACE_LIST_DATETIME_COLUMN_MIN_WIDTH, workspaceColumnHeaderMinWidth } from './WorkspaceListControls'
import { pinWorkspaceStatusColumn } from './workspaceStatusColumn'
import { HighlightedText } from './SearchHighlight'

export type QuoteColumnType = 'image' | 'text' | 'number' | 'time' | 'status' | 'person' | 'progress'
export type QuoteColumnId = 'image' | 'cadImages' | 'materialStyle' | 'sku' | 'legacySystemId' | 'description' | 'customer' | 'status' | 'orderStatus' | 'salesperson' | 'quoter' | 'progress' | 'submittedAt' | 'reviewSubmittedAt' | 'approvedAt' | 'totalWeight' | 'metalPrice' | 'purchaseCost' | 'designFees'

type QuoteColumn = { id: QuoteColumnId; label: string; type: QuoteColumnType; width: number }

export const QUOTE_COLUMN_HEADER_CHROME = WORKSPACE_COLUMN_HEADER_CHROME
export const QUOTE_LIST_DATETIME_COLUMN_MIN_WIDTH = WORKSPACE_LIST_DATETIME_COLUMN_MIN_WIDTH
export const quoteColumnHeaderMinWidth = workspaceColumnHeaderMinWidth

export function formatQuoteListMoney(value: string | number | null | undefined) {
  const numeric = parseDecimal(value)
  if (numeric == null) return '—'
  return `¥${formatMoneyNumber(numeric)}`
}

export function formatQuoteListNumber(value: string | number | null | undefined) {
  if (value == null || value === '') return '—'
  return formatDecimalText(value) || '—'
}

export function formatQuoteMaterialStyle(material?: string | null, style?: string | null) {
  return [material, style].map((part) => part?.trim()).filter(Boolean).join('·')
}

export function QuoteMaterialStyleCell({ material, style }: { material?: string | null; style?: string | null }) {
  const materialText = material?.trim() ?? ''
  const styleText = style?.trim() ?? ''
  const title = formatQuoteMaterialStyle(material, style)
  if (!title) return <span className="text-[#607078]">未填写</span>
  return (
    <span className="block min-w-0 leading-5 text-center" title={title} data-material-style={title}>
      {materialText ? <span className="block truncate"><HighlightedText text={materialText} field="material" /></span> : null}
      {styleText ? <span className="block truncate"><HighlightedText text={styleText} field="style" /></span> : null}
    </span>
  )
}

export const quoteTableColumns: QuoteColumn[] = [
  { id: 'status', label: '状态', type: 'status', width: 184 },
  { id: 'image', label: '产品图', type: 'image', width: 132 },
  { id: 'materialStyle', label: '材质·款式', type: 'text', width: 176 },
  { id: 'cadImages', label: 'CAD图', type: 'image', width: 112 },
  { id: 'sku', label: 'SKU', type: 'text', width: 160 },
  { id: 'legacySystemId', label: '旧报价ID', type: 'text', width: 168 },
  { id: 'description', label: '产品描述', type: 'text', width: 300 },
  { id: 'customer', label: '客户名称', type: 'text', width: 140 },
  { id: 'salesperson', label: '业务员', type: 'person', width: 128 },
  { id: 'quoter', label: '报价员', type: 'person', width: 128 },
  { id: 'progress', label: '流程进度', type: 'progress', width: 420 },
  { id: 'submittedAt', label: '创建时间', type: 'time', width: QUOTE_LIST_DATETIME_COLUMN_MIN_WIDTH },
  { id: 'reviewSubmittedAt', label: '业务提交时间', type: 'time', width: 176 },
  { id: 'approvedAt', label: '审核通过时间', type: 'time', width: 176 },
  { id: 'totalWeight', label: '总重', type: 'number', width: 104 },
  { id: 'metalPrice', label: '金/银价', type: 'number', width: 128 },
  { id: 'purchaseCost', label: '采购成本', type: 'number', width: 132 },
  { id: 'designFees', label: '版费/画图费', type: 'number', width: 160 },
]

export const defaultQuoteColumnOrder = quoteTableColumns.map((column) => column.id)

export function mergeQuoteColumnOrder(savedOrder: QuoteColumnId[]): QuoteColumnId[] {
  const merged: QuoteColumnId[] = []
  const seen = new Set<QuoteColumnId>()
  for (const id of savedOrder) {
    if (!defaultQuoteColumnOrder.includes(id) || seen.has(id)) continue
    seen.add(id)
    merged.push(id)
  }
  for (const id of defaultQuoteColumnOrder) {
    if (seen.has(id)) continue
    const defaultIndex = defaultQuoteColumnOrder.indexOf(id)
    let insertAt = merged.length
    for (let i = defaultIndex - 1; i >= 0; i -= 1) {
      const previous = defaultQuoteColumnOrder[i]
      if (!previous) continue
      const previousIndex = merged.indexOf(previous)
      if (previousIndex >= 0) {
        insertAt = previousIndex + 1
        break
      }
    }
    merged.splice(insertAt, 0, id)
    seen.add(id)
  }
  return pinWorkspaceStatusColumn(merged, 'status')
}

function iconForColumn(column: QuoteColumn) {
  if (column.type === 'image') return ImageIcon
  if (column.type === 'time') return CalendarDays
  if (column.type === 'number') return Hash
  if (column.type === 'status') return CircleDot
  if (column.type === 'progress') return GitBranch
  if (column.type === 'person') return UserRound
  return AlignLeft
}

export function QuoteTypeIcon({ column, size = 14 }: { column: QuoteColumn; size?: number }) {
  const Icon = iconForColumn(column)
  return <Icon size={size} aria-hidden="true" />
}

export function QuoteListControls({ compact = false, columnOrder, visibleColumnIds, onToggleColumn, onReorderColumns, onResetColumns }: {
  compact?: boolean
  columnOrder: QuoteColumnId[]
  visibleColumnIds: QuoteColumnId[]
  onToggleColumn: (id: QuoteColumnId) => void
  onReorderColumns: (source: QuoteColumnId, target: QuoteColumnId, placeAfter: boolean) => void
  onResetColumns: () => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [draggedColumnId, setDraggedColumnId] = useState<QuoteColumnId | null>(null)
  const [dropTarget, setDropTarget] = useState<{ id: QuoteColumnId; placeAfter: boolean } | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const wasOpenRef = useRef(false)
  const visibleSet = useMemo(() => new Set(visibleColumnIds), [visibleColumnIds])
  const visibleColumns = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase()
    return columnOrder.filter((id) => !normalizedQuery || quoteTableColumns.find((column) => column.id === id)?.label.toLocaleLowerCase().includes(normalizedQuery))
  }, [columnOrder, query])

  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false) }
    const escape = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', close, true)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', close, true); document.removeEventListener('keydown', escape) }
  }, [open])

  useEffect(() => {
    if (open) {
      searchRef.current?.focus()
    } else if (wasOpenRef.current) {
      triggerRef.current?.focus()
    }
    wasOpenRef.current = open
  }, [open])

  const getDropPosition = (event: DragEvent<HTMLDivElement>, id: QuoteColumnId) => ({ id, placeAfter: event.clientY > event.currentTarget.getBoundingClientRect().top + event.currentTarget.getBoundingClientRect().height / 2 })
  const moveColumnWithKeyboard = (event: ReactKeyboardEvent<HTMLButtonElement>, id: QuoteColumnId) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    const index = columnOrder.indexOf(id)
    const targetId = columnOrder[index + (event.key === 'ArrowUp' ? -1 : 1)]
    if (!targetId || id === 'status' || targetId === 'status') return
    event.preventDefault()
    onReorderColumns(id, targetId, event.key === 'ArrowDown')
  }
  const triggerClass = `inline-flex h-9 items-center gap-1.5 rounded-md border bg-white px-3 text-sm ${open ? 'border-[#6fb9aa] text-[#087f68]' : 'border-[#dce5e6] text-[#52645c]'}`

  return <div ref={rootRef} className={`relative${compact ? '' : ' mt-3'}`}>
    <button ref={triggerRef} type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((current) => !current)} className={triggerClass}><Columns3 size={15} />字段配置</button>
    {open && <section role="dialog" aria-label="报价字段配置" className="ui-menu absolute right-0 top-[calc(100%+8px)] z-30 w-80 overflow-hidden rounded-lg border border-[#d7e0df] bg-white py-3 shadow-xl shadow-[#17352b]/10"><label className="mx-3 flex h-9 items-center gap-2 rounded-md border border-[#dce5e6] px-2 text-[#607078] focus-within:border-[#6fb9aa] focus-within:ring-2 focus-within:ring-[#d9f3eb]"><Search size={15} /><input ref={searchRef} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索字段" aria-label="搜索字段" className="min-w-0 flex-1 bg-transparent text-sm text-[#2a3c45] outline-none" /></label><div className="mt-2 max-h-[min(480px,calc(100vh-180px))] overflow-y-auto px-2">{visibleColumns.map((id) => { const column = quoteTableColumns.find((item) => item.id === id)!; const visible = visibleSet.has(id); const locked = id === 'status'; const onlyVisible = visible && visibleColumnIds.length === 1; const isDropTarget = dropTarget?.id === id; return <div key={id} data-quote-column-row={id} data-workspace-field-fixed={locked || undefined} onDragOver={(event) => { if (!locked && draggedColumnId && draggedColumnId !== id) { event.preventDefault(); setDropTarget(getDropPosition(event, id)) } }} onDrop={(event) => { event.preventDefault(); const target = getDropPosition(event, id); if (!locked && draggedColumnId && draggedColumnId !== id) onReorderColumns(draggedColumnId, target.id, target.placeAfter); setDraggedColumnId(null); setDropTarget(null) }} className={`relative flex h-10 items-center gap-2 rounded-md px-2 ${visible ? 'text-[#40525b] hover:bg-[#f5f9f7]' : 'text-[#607078] hover:bg-[#fafafa]'}`}>{isDropTarget && <span data-quote-column-drop-indicator className={`pointer-events-none absolute ${dropTarget?.placeAfter ? '-bottom-px' : '-top-px'} left-2 right-2 z-10 h-0.5 rounded bg-[#087f68]`} />}<button type="button" draggable={!locked} disabled={locked} title={locked ? '状态固定在第一列并冻结' : `拖拽${column.label}调整顺序`} aria-label={locked ? '状态固定在第一列并冻结' : `调整${column.label}顺序；可用上下箭头移动`} onKeyDown={(event) => moveColumnWithKeyboard(event, id)} onDragStart={(event) => { event.dataTransfer.effectAllowed = 'move'; setDraggedColumnId(id) }} onDragEnd={() => { setDraggedColumnId(null); setDropTarget(null) }} className="grid size-7 shrink-0 cursor-grab place-items-center rounded text-[#8aa19a] hover:bg-[#eaf5f1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087f68] active:cursor-grabbing"><GripVertical size={16} /></button><QuoteTypeIcon column={column} size={16} /><span className="min-w-0 flex-1 truncate text-sm">{column.label}</span><button type="button" title={visible ? `隐藏${column.label}` : `显示${column.label}`} aria-label={`${visible ? '隐藏' : '显示'}${column.label}`} aria-pressed={visible} disabled={locked || onlyVisible} onClick={() => onToggleColumn(id)} className="grid size-7 place-items-center rounded text-[#61727b] hover:bg-[#eaf5f1] hover:text-[#087f68] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087f68] disabled:opacity-50">{visible ? <Eye size={15} /> : <EyeOff size={15} />}</button></div> })}{!visibleColumns.length && <p className="px-2 py-4 text-center text-sm text-[#607078]">未找到匹配字段</p>}</div><button type="button" onClick={onResetColumns} className="mx-3 mt-2 inline-flex h-8 items-center gap-1 rounded px-1 text-sm font-medium text-[#087f68] hover:bg-[#eef8f5]"><RotateCcw size={14} />恢复默认</button></section>}
  </div>
}
