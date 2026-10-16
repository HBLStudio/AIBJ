import { ChevronDown, Copy, LayoutGrid, Plus, Table2, Trash2 } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { DataWorkspaceNamedView, DataWorkspaceViewKind } from './dataWorkspaceViewStore'
import { popupMenuPosition } from './popupMenuPosition'

const VIEW_MENU_WIDTH = 176

export function DataWorkspaceViews({
  views,
  activeViewId,
  onSelect,
  onAdd,
  onRename,
  onDuplicate,
  onDelete,
  onKindChange,
}: {
  views: DataWorkspaceNamedView[]
  activeViewId: string
  onSelect: (viewId: string) => void
  onAdd: () => void
  onRename: (viewId: string, name: string) => void
  onDuplicate: (viewId: string) => void
  onDelete: (viewId: string) => void
  onKindChange: (viewId: string, kind: DataWorkspaceViewKind) => void
}) {
  const [menuId, setMenuId] = useState<string | null>(null)
  const [menuPos, setMenuPos] = useState<{ left: number; top?: number; bottom?: number; maxHeight: number; placement: 'below' | 'above' } | null>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  const renameRef = useRef<HTMLInputElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const triggersRef = useRef(new Map<string, HTMLButtonElement>())

  useEffect(() => {
    if (!menuId) return
    const close = (event: PointerEvent) => {
      const target = event.target as Node
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) return
      setMenuId(null)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuId(null)
    }
    const dismiss = () => setMenuId(null)
    document.addEventListener('pointerdown', close, true)
    document.addEventListener('keydown', escape)
    window.addEventListener('resize', dismiss)
    window.addEventListener('scroll', dismiss, true)
    return () => {
      document.removeEventListener('pointerdown', close, true)
      document.removeEventListener('keydown', escape)
      window.removeEventListener('resize', dismiss)
      window.removeEventListener('scroll', dismiss, true)
    }
  }, [menuId])

  useLayoutEffect(() => {
    if (!menuId) {
      setMenuPos(null)
      return
    }
    const trigger = triggersRef.current.get(menuId)
    if (!trigger) {
      setMenuPos(null)
      return
    }
    const rect = trigger.getBoundingClientRect()
    setMenuPos(popupMenuPosition(rect, { width: window.innerWidth, height: window.innerHeight }, { menuWidth: VIEW_MENU_WIDTH, preferredHeight: 180 }))
  }, [menuId])

  useEffect(() => {
    if (renamingId) renameRef.current?.select()
  }, [renamingId])

  const startRename = (view: DataWorkspaceNamedView) => {
    setMenuId(null)
    setRenamingId(view.id)
    setName(view.name)
  }

  const commitRename = () => {
    if (!renamingId) return
    const next = name.trim()
    const current = views.find((item) => item.id === renamingId)
    if (next && current && next !== current.name) onRename(renamingId, next)
    setRenamingId(null)
    setName('')
  }

  const menuView = menuId ? views.find((item) => item.id === menuId) : undefined

  return (
    <div ref={rootRef} className="flex min-w-0 items-center gap-1">
      <div
        role="tablist"
        aria-label="视图"
        className="flex min-w-0 items-end gap-0 overflow-x-auto overflow-y-hidden [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
      >
        {views.map((view) => {
          const selected = view.id === activeViewId
          return (
            <div key={view.id} className="relative shrink-0">
              {renamingId === view.id ? (
                <input
                  ref={renameRef}
                  value={name}
                  aria-label="视图名称"
                  onChange={(event) => setName(event.target.value)}
                  onBlur={commitRename}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      commitRename()
                    }
                    if (event.key === 'Escape') {
                      setRenamingId(null)
                      setName('')
                    }
                  }}
                  className="mb-px h-8 w-28 rounded border border-[#6fb9aa] px-2 text-sm font-semibold text-[#1f5f46] outline-none"
                />
              ) : (
                <div className={`flex items-center border-b-2 ${selected ? 'border-[#087f68]' : 'border-transparent'}`}>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    aria-label={view.name}
                    onClick={() => onSelect(view.id)}
                    onDoubleClick={() => startRename(view)}
                    className={`inline-flex h-8 max-w-[160px] items-center gap-1.5 px-2 text-sm ${selected ? 'font-semibold text-[#1f5f46]' : 'text-[#61727b] hover:text-[#2a3c45]'}`}
                  >
                    {view.kind === 'kanban'
                      ? <LayoutGrid size={14} className={selected ? 'text-[#087f68]' : 'text-[#607078]'} />
                      : <Table2 size={14} className={selected ? 'text-[#087f68]' : 'text-[#607078]'} />}
                    <span className="truncate">{view.name}</span>
                  </button>
                  {selected && (
                    <button
                      type="button"
                      ref={(node) => {
                        if (node) triggersRef.current.set(view.id, node)
                        else triggersRef.current.delete(view.id)
                      }}
                      aria-label={`${view.name}操作`}
                      aria-haspopup="menu"
                      aria-expanded={menuId === view.id}
                      title="视图操作"
                      onClick={() => setMenuId((current) => current === view.id ? null : view.id)}
                      className="grid size-7 place-items-center rounded text-[#849087] hover:bg-[#f4f7f6] hover:text-[#40525b]"
                    >
                      <ChevronDown size={14} />
                    </button>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
      <button
        type="button"
        aria-label="添加视图"
        title="添加视图"
        onClick={onAdd}
        className="grid size-8 shrink-0 place-items-center rounded-md text-[#61727b] hover:bg-[#f4f7f6] hover:text-[#087f68]"
      >
        <Plus size={16} />
      </button>
      {menuView && menuPos && createPortal(
        <div
          ref={menuRef}
          role="menu"
          aria-label={`${menuView.name}操作`}
          style={{
            left: menuPos.left,
            width: VIEW_MENU_WIDTH,
            maxHeight: menuPos.maxHeight,
            ...(menuPos.placement === 'below' ? { top: menuPos.top } : { bottom: menuPos.bottom }),
          }}
          className="fixed z-50 overflow-auto rounded-md border border-[#dce5e6] bg-white p-1 shadow-xl"
        >
          <button type="button" role="menuitem" onClick={() => startRename(menuView)} className="flex w-full rounded px-2 py-1.5 text-left text-sm text-[#40525b] hover:bg-[#f4f7f6]">
            重命名
          </button>
          <button type="button" role="menuitem" onClick={() => { onDuplicate(menuView.id); setMenuId(null) }} className="flex w-full items-center gap-1.5 rounded px-2 py-1.5 text-left text-sm text-[#40525b] hover:bg-[#f4f7f6]">
            <Copy size={13} />复制
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => { onKindChange(menuView.id, menuView.kind === 'kanban' ? 'table' : 'kanban'); setMenuId(null) }}
            className="flex w-full items-center gap-1.5 rounded px-2 py-1.5 text-left text-sm text-[#40525b] hover:bg-[#f4f7f6]"
          >
            {menuView.kind === 'kanban'
              ? <><Table2 size={13} />改为表格</>
              : <><LayoutGrid size={13} />改为看板</>}
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={views.length <= 1}
            title={views.length <= 1 ? '至少保留一个视图' : '删除视图'}
            onClick={() => { onDelete(menuView.id); setMenuId(null) }}
            className="flex w-full items-center gap-1.5 rounded px-2 py-1.5 text-left text-sm text-[#a94a36] hover:bg-[#fff7f5] disabled:cursor-not-allowed disabled:text-[#c4b2ad] disabled:hover:bg-transparent"
          >
            <Trash2 size={13} />删除
          </button>
        </div>,
        document.body,
      )}
    </div>
  )
}
