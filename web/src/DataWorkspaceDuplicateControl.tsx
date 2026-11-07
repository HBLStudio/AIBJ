import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { Check, ListChecks, RotateCcw, Search } from 'lucide-react'
import {
  DATA_WORKSPACE_DUPLICATE_KEY_LIMIT,
  dataWorkspaceDuplicateEligibleColumns,
  sanitizeDataWorkspaceDuplicateKeyFields,
} from '../../shared/data-workspace-duplicate'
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

export function DataWorkspaceDuplicateControl({
  category,
  columns,
  selected,
  onChange,
}: {
  category: string
  columns: string[]
  selected: string[]
  onChange: (fields: string[]) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [menuStyle, setMenuStyle] = useState<CSSProperties | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLElement>(null)
  const options = useMemo(() => dataWorkspaceDuplicateEligibleColumns(columns), [columns])
  const keys = useMemo(() => sanitizeDataWorkspaceDuplicateKeyFields(selected, columns), [columns, selected])
  const filtered = options.filter((column) => !query.trim() || referenceColumnDisplayLabel(category, column).includes(query.trim()))
  const atLimit = keys.length >= DATA_WORKSPACE_DUPLICATE_KEY_LIMIT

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

  const toggle = (field: string) => {
    if (keys.includes(field)) {
      onChange(keys.filter((item) => item !== field))
      return
    }
    if (atLimit) return
    onChange([...keys, field])
  }

  const menu = open && menuStyle ? createPortal(
    <section
      ref={menuRef}
      role="dialog"
      aria-label="选择重复判断列"
      style={menuStyle}
      className="ui-menu flex flex-col overflow-hidden rounded-lg border border-[#d7e0df] bg-white py-3 shadow-xl shadow-[#17352b]/10"
    >
      <label className="mx-3 flex h-9 shrink-0 items-center gap-2 rounded-md border border-[#dce5e6] px-2 text-[#607078] focus-within:border-[#6fb9aa] focus-within:ring-2 focus-within:ring-[#d9f3eb]">
        <Search size={15} />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索字段"
          aria-label="搜索重复判断字段"
          className="min-w-0 flex-1 bg-transparent text-sm text-[#2a3c45] outline-none"
        />
      </label>
      <div className="mt-2 min-h-0 flex-1 overflow-y-auto px-2">
        {filtered.length === 0 ? (
          <p className="px-2 py-6 text-center text-sm text-[#607078]">没有可用于重复判断的字段</p>
        ) : (
          <div className="flex flex-col gap-0.5">
            {filtered.map((column) => {
              const checked = keys.includes(column)
              const disabled = atLimit && !checked
              return (
                <button
                  key={column}
                  type="button"
                  aria-pressed={checked}
                  disabled={disabled}
                  onClick={() => toggle(column)}
                  className={`flex h-9 w-full items-center gap-2 rounded-md px-2 text-left text-sm ${checked ? 'bg-[#eef8f5] font-medium text-[#087f68]' : 'text-[#40525b] hover:bg-[#f5f9f7]'} disabled:text-[#607078] disabled:hover:bg-transparent`}
                >
                  <span className={`grid size-4 shrink-0 place-items-center rounded border ${checked ? 'border-[#087f68] bg-[#087f68] text-white' : 'border-[#c5d2d0] bg-white'}`}>
                    {checked ? <Check size={12} strokeWidth={3} aria-hidden="true" /> : null}
                  </span>
                  <span className="min-w-0 truncate">{referenceColumnDisplayLabel(category, column)}</span>
                </button>
              )
            })}
          </div>
        )}
      </div>
      {atLimit && (
        <p className="shrink-0 px-3 pt-1 text-xs text-[#825e2d]">最多选择 {DATA_WORKSPACE_DUPLICATE_KEY_LIMIT} 列</p>
      )}
      <button
        type="button"
        disabled={!keys.length}
        onClick={() => onChange([])}
        className="mx-3 mt-2 inline-flex h-8 shrink-0 items-center gap-1 rounded px-1 text-sm font-medium text-[#087f68] hover:bg-[#eef8f5] disabled:text-[#607078] disabled:hover:bg-transparent"
      >
        <RotateCcw size={14} />清空
      </button>
    </section>,
    document.body,
  ) : null

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-pressed={keys.length > 0}
        onClick={() => setOpen((value) => !value)}
        className={`inline-flex h-9 items-center gap-1.5 rounded-md border bg-white px-3 text-sm ${open || keys.length ? 'border-[#6fb9aa] text-[#087f68]' : 'border-[#dce5e6] text-[#52645c]'}`}
      >
        <ListChecks size={15} />
        {keys.length ? `重复判断 · ${keys.length}列` : '重复判断'}
      </button>
      {menu}
    </div>
  )
}
