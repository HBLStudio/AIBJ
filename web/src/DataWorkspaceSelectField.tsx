import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, X } from 'lucide-react'
import { popupMenuStyle } from './popupMenuPosition'
import { DataWorkspaceSelectTag } from './DataWorkspaceSelectTag'
import {
  dataWorkspaceSelectItemLabel,
  dataWorkspaceSelectItemValue,
  dataWorkspaceSelectItems,
  isDataWorkspaceSelectAddItem,
} from './dataWorkspaceSelect'

export function DataWorkspaceSelectField({
  column,
  value,
  options,
  disabled,
  placeholder,
  autoFocus,
  onChange,
}: {
  column: string
  value: string
  options: string[]
  disabled?: boolean
  placeholder?: string
  autoFocus?: boolean
  onChange: (value: string) => void
}) {
  const triggerRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const listId = useId()
  const [open, setOpen] = useState(false)
  const [rect, setRect] = useState<DOMRect | null>(null)
  const [query, setQuery] = useState('')
  const [highlight, setHighlight] = useState(0)
  const { items, trimmed } = useMemo(() => dataWorkspaceSelectItems(options, query), [options, query])

  useEffect(() => {
    if (!open) return
    const node = triggerRef.current
    if (!node) return
    const update = () => setRect(node.getBoundingClientRect())
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return
      setOpen(false)
      setQuery('')
    }
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      setQuery('')
      triggerRef.current?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [open])

  const menuReady = open && rect !== null
  useLayoutEffect(() => {
    if (menuReady) inputRef.current?.focus()
  }, [menuReady])

  const pick = (option: string) => {
    onChange(option)
    setOpen(false)
    setQuery('')
    triggerRef.current?.focus()
  }

  const pickHighlight = () => {
    const selected = items[highlight]
    if (selected) pick(dataWorkspaceSelectItemValue(selected, query))
    else setOpen(false)
  }

  const menuWidth = rect ? Math.max(240, Math.round(rect.width)) : 240
  const style = rect ? popupMenuStyle(rect, menuWidth) : undefined

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={column}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        disabled={disabled}
        autoFocus={autoFocus}
        onClick={() => {
          if (disabled) return
          setOpen((current) => !current)
          setQuery('')
          const currentIndex = options.findIndex((item) => item === value)
          setHighlight(currentIndex >= 0 ? currentIndex : 0)
        }}
        className="flex h-9 w-full min-w-0 items-center gap-1 rounded-md border border-[#dce5e6] bg-white px-2.5 text-left outline-none hover:border-[#8fbcb0] focus:border-[#087f68] disabled:opacity-50"
      >
        {value ? (
          <>
            <DataWorkspaceSelectTag value={value} />
            <span
              role="button"
              aria-label={`清空${column}`}
              className="ml-auto grid size-4 shrink-0 place-items-center rounded text-[#607078] hover:bg-[#eef1f2] hover:text-[#40525b]"
              onClick={(event) => {
                event.preventDefault()
                event.stopPropagation()
                onChange('')
              }}
            >
              <X size={12} />
            </span>
          </>
        ) : (
          <span className="min-w-0 flex-1 truncate text-[#607078]">{placeholder || '请选择'}</span>
        )}
        <ChevronDown
          size={14}
          aria-hidden="true"
          className={`shrink-0 text-[#607078] transition ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {open && style && createPortal(
        <div
          ref={menuRef}
          data-field-select-menu="true"
          className="fixed z-[130] flex flex-col overflow-hidden rounded-md border border-[#dce5e6] bg-white shadow-lg"
          style={{
            left: style.left,
            width: menuWidth,
            maxHeight: style.maxHeight,
            ...(style.placement === 'below' ? { top: style.top } : { bottom: style.bottom }),
          }}
        >
          <div className="shrink-0 border-b border-[#edf1f2] px-2 py-1.5">
            <input
              ref={inputRef}
              aria-expanded="true"
              aria-controls={listId}
              aria-autocomplete="list"
              aria-label={`搜索${column}`}
              value={query}
              size={1}
              autoComplete="off"
              disabled={disabled}
              placeholder="搜索"
              onChange={(event) => {
                setQuery(event.target.value)
                setHighlight(0)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault()
                  event.stopPropagation()
                  setOpen(false)
                  setQuery('')
                  triggerRef.current?.focus()
                  return
                }
                if (event.key === 'ArrowDown') {
                  event.preventDefault()
                  if (items.length) setHighlight((current) => (current + 1) % items.length)
                  return
                }
                if (event.key === 'ArrowUp') {
                  event.preventDefault()
                  if (items.length) setHighlight((current) => (current - 1 + items.length) % items.length)
                  return
                }
                if (event.key === 'Enter') {
                  event.preventDefault()
                  event.stopPropagation()
                  pickHighlight()
                  return
                }
              }}
              className="h-8 w-full rounded border border-[#dce5e6] bg-white px-2 text-sm text-[#2a3c45] outline-none focus:border-[#087f68]"
            />
          </div>
          <div
            id={listId}
            role="listbox"
            aria-label={`${column}候选项`}
            className="min-h-0 flex-1 overflow-auto py-1"
          >
            {items.length === 0 ? (
              <div className="px-3 py-2 text-xs text-[#607078]">{trimmed ? '没有匹配的候选项' : '没有候选项'}</div>
            ) : items.map((item, index) => {
              const adding = isDataWorkspaceSelectAddItem(item)
              const label = dataWorkspaceSelectItemLabel(item, query)
              const optionValue = dataWorkspaceSelectItemValue(item, query)
              const current = !adding && optionValue === value
              return (
                <button
                  key={item}
                  type="button"
                  role="option"
                  aria-selected={index === highlight}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setHighlight(index)}
                  onClick={() => pick(optionValue)}
                  className={`flex w-full min-w-0 items-center justify-between gap-2 px-2.5 py-1.5 text-left text-sm ${index === highlight ? 'bg-[#eef8f5]' : 'bg-white'}`}
                >
                  {adding ? (
                    <span className="truncate text-[#087f68]">{label}</span>
                  ) : (
                    <DataWorkspaceSelectTag value={optionValue} />
                  )}
                  {current ? <Check size={14} className="shrink-0 text-[#087f68]" aria-hidden="true" /> : null}
                </button>
              )
            })}
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
