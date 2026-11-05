import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Check, X } from 'lucide-react'
import { popupMenuStyle } from './popupMenuPosition'
import { DataWorkspaceSelectTag } from './DataWorkspaceSelectTag'
import {
  dataWorkspaceSelectItemLabel,
  dataWorkspaceSelectItemValue,
  dataWorkspaceSelectItems,
  isDataWorkspaceSelectAddItem,
} from './dataWorkspaceSelect'

export function DataWorkspaceSelectEditor({
  column,
  value,
  options,
  disabled,
  placeholder,
  inputRef,
  onCommit,
  onCancel,
  onTab,
}: {
  column: string
  value: string
  options: string[]
  disabled?: boolean
  placeholder?: string
  inputRef: RefObject<HTMLInputElement | HTMLTextAreaElement | null>
  onCommit: (value: string) => void
  onCancel: () => void
  onTab: (shift: boolean, value: string) => void
}) {
  const cellRef = useRef<HTMLDivElement>(null)
  const [rect, setRect] = useState<DOMRect | null>(null)
  const [query, setQuery] = useState('')
  const [highlight, setHighlight] = useState(() => {
    const currentIndex = options.findIndex((item) => item === value)
    return currentIndex >= 0 ? currentIndex : 0
  })
  const { items, trimmed } = useMemo(() => dataWorkspaceSelectItems(options, query), [options, query])

  useEffect(() => {
    const node = cellRef.current
    if (!node) return
    const update = () => setRect(node.getBoundingClientRect())
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [])

  const pick = (option: string) => {
    onCommit(option)
  }

  const pickHighlight = () => {
    const selected = items[highlight]
    if (selected) pick(dataWorkspaceSelectItemValue(selected, query))
    else onCommit(value)
  }

  const menuWidth = rect ? Math.max(240, Math.round(rect.width)) : 240
  const style = rect ? popupMenuStyle(rect, menuWidth) : undefined

  return (
    <>
      <div
        ref={cellRef}
        className="flex h-10 min-w-0 items-center gap-1 overflow-hidden px-2.5 ring-2 ring-inset ring-[#087f68]"
      >
        {value ? (
          <>
            <DataWorkspaceSelectTag value={value} />
            <button
              type="button"
              aria-label={`清空${column}`}
              disabled={disabled}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick('')}
              className="grid size-4 shrink-0 place-items-center rounded text-[#607078] hover:bg-[#eef1f2] hover:text-[#40525b]"
            >
              <X size={12} />
            </button>
          </>
        ) : placeholder ? (
          <span className="truncate text-[#607078]">{placeholder}</span>
        ) : null}
      </div>
      {style && createPortal(
        <div
          className="fixed z-40 flex flex-col overflow-hidden rounded-md border border-[#dce5e6] bg-white shadow-lg"
          style={{
            left: style.left,
            width: menuWidth,
            maxHeight: style.maxHeight,
            ...(style.placement === 'below' ? { top: style.top } : { bottom: style.bottom }),
          }}
        >
          <div className="shrink-0 border-b border-[#edf1f2] px-2 py-1.5">
            <input
              ref={(node) => { inputRef.current = node }}
              aria-expanded="true"
              aria-controls={`data-workspace-select-${column}`}
              aria-autocomplete="list"
              aria-label={`编辑${column}`}
              value={query}
              size={1}
              autoComplete="off"
              disabled={disabled}
              placeholder="搜索"
              autoFocus
              onChange={(event) => {
                setQuery(event.target.value)
                setHighlight(0)
              }}
              onBlur={() => onCancel()}
              onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
                if (event.key === 'Escape') {
                  event.preventDefault()
                  onCancel()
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
                  pickHighlight()
                  return
                }
                if (event.key === 'Tab') {
                  event.preventDefault()
                  const selected = items[highlight]
                  onTab(event.shiftKey, selected ? dataWorkspaceSelectItemValue(selected, query) : value)
                }
              }}
              className="h-8 w-full rounded border border-[#dce5e6] bg-white px-2 text-sm text-[#2a3c45] outline-none focus:border-[#087f68]"
            />
          </div>
          <div
            id={`data-workspace-select-${column}`}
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
