import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useDetailErrorNotification } from './DetailErrorNotifications'
import { Columns3, Eye, EyeOff, GripVertical, RotateCcw, Search } from 'lucide-react'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { runMutationWithReadReconciliation } from './mutationReconcile'

export type ReferenceTableView = {
  columnOrder: string[]
  hiddenColumns: string[]
}

function reorderColumns(order: string[], source: string, target: string, placeAfter: boolean) {
  if (source === target) return order
  const next = order.filter((id) => id !== source)
  const targetIndex = next.indexOf(target)
  if (targetIndex < 0) return order
  next.splice(targetIndex + (placeAfter ? 1 : 0), 0, source)
  return next
}

function sameView(left: ReferenceTableView, right: ReferenceTableView) {
  return JSON.stringify(left.columnOrder) === JSON.stringify(right.columnOrder)
    && JSON.stringify(left.hiddenColumns) === JSON.stringify(right.hiddenColumns)
}

export function ReferenceTableColumnSettings({
  category,
  columns,
  hiddenColumns,
  onSaved,
}: {
  category: string
  columns: string[]
  hiddenColumns: string[]
  onSaved: (view: ReferenceTableView) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [columnOrder, setColumnOrder] = useState(columns)
  const [hidden, setHidden] = useState(hiddenColumns)
  const [dragged, setDragged] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<{ id: string; placeAfter: boolean } | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const notificationErrors = useDetailErrorNotification(error, '参考表字段配置保存失败')
  const rootRef = useRef<HTMLDivElement>(null)
  const visibleIds = useMemo(() => columnOrder.filter((id) => !hidden.includes(id)), [columnOrder, hidden])
  const visibleSet = useMemo(() => new Set(visibleIds), [visibleIds])
  const filtered = columnOrder.filter((id) => !query.trim() || id.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))

  useEffect(() => {
    setColumnOrder(columns)
    setHidden(hiddenColumns)
  }, [columns, hiddenColumns])

  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', close, true)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', close, true)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  const persist = async (view: ReferenceTableView) => {
    setSaving(true)
    setError(null)
    try {
      const saved = await runMutationWithReadReconciliation(
        () => requestJson<ReferenceTableView>(`/api/reference-table-views/${encodeURIComponent(category)}`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(view),
        }),
        () => requestJson<ReferenceTableView>(`/api/reference-table-views/${encodeURIComponent(category)}`),
        (current) => sameView(current, view),
      )
      onSaved(saved)
    } catch (reason) {
      setError(readableApiError(reason, '参考表字段配置保存失败，请稍后重试'))
    } finally {
      setSaving(false)
    }
  }

  const applyOrder = (nextOrder: string[]) => {
    const nextHidden = hidden.filter((id) => nextOrder.includes(id))
    setColumnOrder(nextOrder)
    setHidden(nextHidden)
    void persist({ columnOrder: nextOrder, hiddenColumns: nextHidden })
  }

  const toggleColumn = (id: string) => {
    const nextHidden = hidden.includes(id)
      ? hidden.filter((item) => item !== id)
      : [...hidden, id]
    if (columnOrder.every((column) => nextHidden.includes(column))) return
    setHidden(nextHidden)
    void persist({ columnOrder, hiddenColumns: nextHidden })
  }

  const resetColumns = () => {
    setColumnOrder(columns)
    setHidden([])
    void persist({ columnOrder: columns, hiddenColumns: [] })
  }

  const moveWithKeyboard = (event: ReactKeyboardEvent<HTMLButtonElement>, id: string) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    const index = columnOrder.indexOf(id)
    const target = columnOrder[index + (event.key === 'ArrowUp' ? -1 : 1)]
    if (!target) return
    event.preventDefault()
    applyOrder(reorderColumns(columnOrder, id, target, event.key === 'ArrowDown'))
  }

  const dropPosition = (event: DragEvent<HTMLDivElement>, id: string) => ({
    id,
    placeAfter: event.clientY > event.currentTarget.getBoundingClientRect().top + event.currentTarget.getBoundingClientRect().height / 2,
  })

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={saving}
        onClick={() => setOpen((current) => !current)}
        className={`inline-flex h-9 items-center gap-1.5 rounded-md border bg-white px-3 text-sm ${open ? 'border-[#6fb9aa] text-[#087f68]' : 'border-[#dce5e6] text-[#52645c]'}`}
      >
        <Columns3 size={15} />
        字段配置
      </button>
      {open && (
        <section role="dialog" aria-label="字段配置" className="ui-menu absolute right-0 top-[calc(100%+8px)] z-30 w-80 overflow-hidden rounded-lg border border-[#d7e0df] bg-white py-3 shadow-xl shadow-[#17352b]/10">
          <label className="mx-3 flex h-9 items-center gap-2 rounded-md border border-[#dce5e6] px-2 text-[#607078] focus-within:border-[#6fb9aa] focus-within:ring-2 focus-within:ring-[#d9f3eb]">
            <Search size={15} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索字段"
              aria-label="搜索字段"
              className="min-w-0 flex-1 bg-transparent text-sm text-[#2a3c45] outline-none"
            />
          </label>
          <div className="mt-2 max-h-[min(480px,calc(100vh-180px))] overflow-y-auto px-2">
            {filtered.map((id) => {
              const visible = visibleSet.has(id)
              const onlyVisible = visible && visibleIds.length === 1
              const isDropTarget = dropTarget?.id === id
              return (
                <div
                  key={id}
                  onDragOver={(event) => {
                    if (!dragged || dragged === id) return
                    event.preventDefault()
                    setDropTarget(dropPosition(event, id))
                  }}
                  onDrop={(event) => {
                    event.preventDefault()
                    const target = dropPosition(event, id)
                    if (dragged && dragged !== id) applyOrder(reorderColumns(columnOrder, dragged, target.id, target.placeAfter))
                    setDragged(null)
                    setDropTarget(null)
                  }}
                  className={`relative flex h-10 items-center gap-2 rounded-md px-2 ${visible ? 'text-[#40525b] hover:bg-[#f5f9f7]' : 'text-[#607078] hover:bg-[#fafafa]'}`}
                >
                  {isDropTarget && (
                    <span className={`pointer-events-none absolute ${dropTarget?.placeAfter ? '-bottom-px' : '-top-px'} left-2 right-2 z-10 h-0.5 rounded bg-[#087f68]`} />
                  )}
                  <button
                    type="button"
                    draggable
                    title={`拖拽${id}调整顺序`}
                    aria-label={`调整${id}顺序；可用上下箭头移动`}
                    onKeyDown={(event) => moveWithKeyboard(event, id)}
                    onDragStart={() => setDragged(id)}
                    onDragEnd={() => {
                      setDragged(null)
                      setDropTarget(null)
                    }}
                    className="grid size-7 shrink-0 cursor-grab place-items-center rounded text-[#8aa19a] hover:bg-[#eaf5f1] active:cursor-grabbing"
                  >
                    <GripVertical size={16} />
                  </button>
                  <span className="min-w-0 flex-1 truncate text-sm">{id}</span>
                  <button
                    type="button"
                    title={visible ? `隐藏${id}` : `显示${id}`}
                    aria-label={`${visible ? '隐藏' : '显示'}${id}`}
                    aria-pressed={visible}
                    disabled={onlyVisible || saving}
                    onClick={() => toggleColumn(id)}
                    className="grid size-7 place-items-center rounded text-[#61727b] hover:bg-[#eaf5f1] hover:text-[#087f68] disabled:opacity-50"
                  >
                    {visible ? <Eye size={15} /> : <EyeOff size={15} />}
                  </button>
                </div>
              )
            })}
            {!filtered.length && <p className="px-2 py-4 text-center text-sm text-[#607078]">未找到匹配字段</p>}
          </div>
          {!notificationErrors && error && <p role="alert" className="mx-3 mt-2 text-xs text-[#a94a36]">{error}</p>}
          <button type="button" disabled={saving} onClick={resetColumns} className="mx-3 mt-2 inline-flex h-8 items-center gap-1 rounded px-1 text-sm font-medium text-[#087f68] hover:bg-[#eef8f5] disabled:opacity-50">
            <RotateCcw size={14} />
            恢复默认
          </button>
        </section>
      )}
    </div>
  )
}
