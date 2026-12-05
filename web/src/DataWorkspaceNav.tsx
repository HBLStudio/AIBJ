import { useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { ChevronLeft, ChevronRight, GripVertical, Search } from 'lucide-react'
import { dataWorkspaceNavGroup, groupDataWorkspaceTables } from '../../shared/data-workspace-nav-order'
import { referenceTableDisplayName } from '../../shared/reference-config'

type DataTable = { category: string; total: number; pending: number }

export function DataWorkspaceNav({
  collapsed,
  tableQuery,
  tables,
  category,
  canReorder,
  onQueryChange,
  onSelect,
  onToggle,
  onReorder,
}: {
  collapsed: boolean
  tableQuery: string
  tables: DataTable[]
  category: string | null
  canReorder: boolean
  onQueryChange: (value: string) => void
  onSelect: (category: string) => void
  onToggle: (collapsed: boolean) => void
  onReorder: (source: string, target: string, after: boolean) => void
}) {
  const [dragged, setDragged] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<{ id: string; after: boolean } | null>(null)

  const moveWithKeyboard = (event: ReactKeyboardEvent<HTMLButtonElement>, id: string) => {
    if (!canReorder || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
    const index = tables.findIndex((item) => item.category === id)
    const direction = event.key === 'ArrowUp' ? -1 : 1
    const target = tables[index + direction]
    if (!target || dataWorkspaceNavGroup(target.category) !== dataWorkspaceNavGroup(id)) return
    event.preventDefault()
    onReorder(id, target.category, direction > 0)
  }

  if (collapsed) {
    return (
      <button
        type="button"
        aria-label="展开参考表列表"
        title="展开参考表列表"
        onClick={() => onToggle(false)}
        className="flex h-full w-10 shrink-0 items-start justify-center rounded-lg border border-[#dce5e6] bg-white pt-2 text-[#61727b] hover:text-[#087f68]"
      >
        <ChevronRight size={16} />
      </button>
    )
  }

  return (
    <nav aria-label="参考表" className="flex w-56 shrink-0 flex-col rounded-lg border border-[#dce5e6] bg-white p-2">
      <div className="mb-2 flex items-center gap-1">
        <label className="relative min-w-0 flex-1">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
          <input
            value={tableQuery}
            onChange={(event) => onQueryChange(event.target.value)}
            placeholder="筛选表名"
            aria-label="筛选参考表"
            className="h-8 w-full rounded-md border border-[#dce5e6] bg-[#f8fafb] pl-8 pr-2 text-xs outline-none focus:border-[#6fb9aa]"
          />
        </label>
        <button type="button" aria-label="收起参考表列表" title="收起参考表列表" onClick={() => onToggle(true)} className="grid size-8 shrink-0 place-items-center rounded-md text-[#61727b] hover:bg-[#f4f7f6] hover:text-[#087f68]">
          <ChevronLeft size={16} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tables.length === 0 && <p className="px-2 py-6 text-center text-xs text-[#607078]">没有匹配的参考表</p>}
        {groupDataWorkspaceTables(tables).map((group) => group.tables.length > 0 && (
          <section key={group.name} aria-label={group.name} className="mb-3 last:mb-0">
            <h2 className="px-2 pb-1 pt-2 text-[11px] font-semibold text-muted">{group.name}</h2>
            {group.tables.map((item) => {
          const active = item.category === category
          const target = dropTarget?.id === item.category
          return (
            <div
              key={item.category}
              onDragOver={(event) => {
                if (!canReorder || !dragged || dragged === item.category || dataWorkspaceNavGroup(dragged) !== group.name) return
                event.preventDefault()
                event.dataTransfer.dropEffect = 'move'
                const box = event.currentTarget.getBoundingClientRect()
                setDropTarget({ id: item.category, after: event.clientY > box.top + box.height / 2 })
              }}
              onDrop={(event) => {
                event.preventDefault()
                if (canReorder && dragged && dragged !== item.category && dataWorkspaceNavGroup(dragged) === group.name) onReorder(dragged, item.category, dropTarget?.after ?? false)
                setDragged(null)
                setDropTarget(null)
              }}
              className={`relative mb-0.5 flex w-full items-center rounded-md ${active ? 'bg-brand-surface font-semibold text-brand' : 'text-text hover:bg-surface-muted'}`}
            >
              {target && <span className={`pointer-events-none absolute ${dropTarget?.after ? '-bottom-px' : '-top-px'} left-2 right-2 z-10 h-0.5 rounded bg-[#087f68]`} />}
              {canReorder && (
                <button
                  type="button"
                  draggable
                  title={`拖拽调整${referenceTableDisplayName(item.category)}顺序`}
                  aria-label={`调整${referenceTableDisplayName(item.category)}顺序；可用上下箭头移动`}
                  onKeyDown={(event) => moveWithKeyboard(event, item.category)}
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = 'move'
                    event.dataTransfer.setData('text/plain', item.category)
                    setDragged(item.category)
                  }}
                  onDragEnd={() => {
                    setDragged(null)
                    setDropTarget(null)
                  }}
                  className="grid size-7 shrink-0 cursor-grab place-items-center rounded text-[#8aa19a] hover:bg-[#eaf5f1] active:cursor-grabbing"
                >
                  <GripVertical size={14} />
                </button>
              )}
              <button
                type="button"
                draggable={false}
                onClick={() => onSelect(item.category)}
                className={`flex min-w-0 flex-1 items-center justify-between py-1.5 pr-2 text-left text-[13px] ${canReorder ? 'pl-0' : 'pl-2'}`}
              >
                <span className="truncate">{referenceTableDisplayName(item.category)}</span>
                <span className="ml-2 flex shrink-0 items-center gap-1 text-[11px] text-muted">
                  {item.total}
                  {item.pending > 0 && (
                    <span className="rounded bg-[#fff4e5] px-1 font-medium text-[#a45c2c]" title={`${item.pending} 条待同步`}>{item.pending}</span>
                  )}
                </span>
              </button>
            </div>
          )
            })}
          </section>
        ))}
      </div>
    </nav>
  )
}
