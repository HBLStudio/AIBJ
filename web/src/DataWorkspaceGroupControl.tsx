import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { Layers, RotateCcw, Search } from 'lucide-react'
import { dataWorkspaceGroupableColumns, dataWorkspaceGroupControlLabel } from './dataWorkspaceGroup'
import { popupMenuStyle } from './popupMenuPosition'
import { referenceColumnDisplayLabel } from '../../shared/reference-config'

const MENU_WIDTH = 288
const MENU_PREFERRED_HEIGHT = 320

function sameMenuStyle(current: CSSProperties | null, next: CSSProperties) {
  if (!current) return false
  return current.left === next.left
    && current.top === next.top
    && current.bottom === next.bottom
    && current.maxHeight === next.maxHeight
    && current.width === next.width
}

export function DataWorkspaceGroupControl({
  category,
  columns,
  groupField,
  lockedFields = [],
  onChange,
}: {
  category: string
  columns: string[]
  groupField: string
  lockedFields?: readonly string[]
  onChange: (field: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [menuStyle, setMenuStyle] = useState<CSSProperties | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLElement>(null)
  const locked = lockedFields.length > 0
  const label = dataWorkspaceGroupControlLabel((locked ? lockedFields : (groupField ? [groupField] : [])).map((field) => referenceColumnDisplayLabel(category, field)))
  const options = useMemo(() => dataWorkspaceGroupableColumns(columns), [columns])
  const filtered = options.filter((column) => !query.trim() || referenceColumnDisplayLabel(category, column).includes(query.trim()))
  const active = locked || Boolean(groupField)

  useEffect(() => {
    if (!open) {
      setQuery('')
      return
    }
    const close = (event: PointerEvent) => {
      const target = event.target as Node
      if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', close, true)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', close, true)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  useLayoutEffect(() => {
    if (!open) {
      setMenuStyle(null)
      return
    }
    const update = () => {
      const rect = rootRef.current?.getBoundingClientRect()
      if (!rect) return
      const position = popupMenuStyle(
        { left: rect.right - MENU_WIDTH, top: rect.top, bottom: rect.bottom },
        MENU_WIDTH,
        MENU_PREFERRED_HEIGHT,
      )
      const next: CSSProperties = {
        position: 'fixed',
        left: position.left,
        width: MENU_WIDTH,
        maxHeight: position.maxHeight,
        zIndex: 80,
        ...(position.placement === 'below'
          ? { top: position.top, bottom: 'auto' }
          : { bottom: position.bottom, top: 'auto' }),
      }
      setMenuStyle((current) => sameMenuStyle(current, next) ? current : next)
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [open])

  const pick = (field: string) => {
    onChange(field)
    setOpen(false)
  }

  const menu = open && menuStyle ? createPortal(
    <section
      ref={menuRef}
      role="dialog"
      aria-label="选择分组字段"
      style={menuStyle}
      className="ui-menu flex flex-col overflow-hidden rounded-lg border border-[#d7e0df] bg-white py-3 shadow-xl shadow-[#17352b]/10"
    >
      {locked ? (
        <div className="px-3 text-sm leading-6 text-[#40525b]">
          <p>当前按「重复判断」已选的列自动分组，这里不能另选。</p>
          <p className="mt-2 truncate text-xs text-[#087f68]" title={lockedFields.join('、')}>当前：{lockedFields.join('、')}</p>
        </div>
      ) : (
        <>
          <label className="mx-3 flex h-9 shrink-0 items-center gap-2 rounded-md border border-[#dce5e6] px-2 text-[#607078] focus-within:border-[#6fb9aa] focus-within:ring-2 focus-within:ring-[#d9f3eb]">
            <Search size={15} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索字段"
              aria-label="搜索分组字段"
              className="min-w-0 flex-1 bg-transparent text-sm text-[#2a3c45] outline-none"
            />
          </label>
          <div className="mt-2 min-h-0 flex-1 overflow-y-auto px-2">
            {filtered.length === 0 ? (
              <p className="px-2 py-6 text-center text-sm text-[#607078]">没有可分组的字段</p>
            ) : filtered.map((column) => (
              <button
                key={column}
                type="button"
                aria-pressed={groupField === column}
                onClick={() => pick(column)}
                className={`flex h-9 w-full items-center rounded-md px-2 text-left text-sm ${groupField === column ? 'bg-[#eef8f5] font-medium text-[#087f68]' : 'text-[#40525b] hover:bg-[#f5f9f7]'}`}
              >
                {referenceColumnDisplayLabel(category, column)}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={!groupField}
            onClick={() => pick('')}
            className="mx-3 mt-2 inline-flex h-8 shrink-0 items-center gap-1 rounded px-1 text-sm font-medium text-[#087f68] hover:bg-[#eef8f5] disabled:text-[#607078] disabled:hover:bg-transparent"
          >
            <RotateCcw size={14} />取消分组
          </button>
        </>
      )}
    </section>,
    document.body,
  ) : null

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-pressed={active}
        onClick={() => setOpen((value) => !value)}
        className={`inline-flex h-9 items-center gap-1.5 rounded-md border bg-white px-3 text-sm ${open || active ? 'border-[#6fb9aa] text-[#087f68]' : 'border-[#dce5e6] text-[#52645c]'}`}
      >
        <Layers size={15} />
        {label}
      </button>
      {menu}
    </div>
  )
}
