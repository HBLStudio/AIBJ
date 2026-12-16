import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent, type ReactNode } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { createPortal } from 'react-dom'
import { filterFieldSelectItems, useFieldSelectClipboard } from './fieldSelectClipboard'
import { popupMenuPosition } from './popupMenuPosition'

export type FieldSelectOption = { value: string; label: string }

function toOptions(options: readonly string[] | readonly FieldSelectOption[]): FieldSelectOption[] {
  return options.map((option) => typeof option === 'string' ? { value: option, label: option } : option)
}

function buildItems(
  options: readonly string[] | readonly FieldSelectOption[],
  value: string,
  includeEmpty: boolean,
  emptyLabel: string,
): FieldSelectOption[] {
  const mapped = toOptions(options)
  const items = includeEmpty ? [{ value: '', label: emptyLabel }, ...mapped] : [...mapped]
  if (value && !items.some((item) => item.value === value)) {
    items.splice(includeEmpty ? 1 : 0, 0, { value, label: value })
  }
  return items
}

export function FieldSelect({
  ariaLabel,
  value,
  options,
  disabled = false,
  includeEmpty = true,
  emptyLabel = '—',
  searchable = false,
  clipboard = false,
  invalid = false,
  size = 'md',
  variant = 'field',
  menuHint,
  renderValue,
  renderOption,
  onChange,
  autoFocus = false,
  openOnMount = false,
  onBlur,
  onCancel,
  onClear,
  anchorSelector,
  menuZIndex = 80,
}: {
  ariaLabel: string
  value: string
  options: readonly string[] | readonly FieldSelectOption[]
  disabled?: boolean
  includeEmpty?: boolean
  emptyLabel?: string
  searchable?: boolean
  clipboard?: boolean
  invalid?: boolean
  size?: 'sm' | 'md'
  variant?: 'field' | 'search-scope'
  menuHint?: string
  renderValue?: (option: FieldSelectOption) => ReactNode
  renderOption?: (option: FieldSelectOption) => ReactNode
  onChange: (value: string) => void
  autoFocus?: boolean
  openOnMount?: boolean
  onBlur?: () => void
  onCancel?: () => void
  onClear?: () => void
  anchorSelector?: string
  menuZIndex?: number
}) {
  const [open, setOpen] = useState(openOnMount)
  const [query, setQuery] = useState('')
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({})
  const [highlighted, setHighlighted] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const blurTimerRef = useRef<number | null>(null)
  const typeaheadRef = useRef({ query: '', at: 0 })
  const listId = useId()
  const searchScope = variant === 'search-scope'
  useLayoutEffect(() => {
    if (autoFocus) rootRef.current?.querySelector<HTMLButtonElement>('[role="combobox"]')?.focus()
  }, [autoFocus])
  const finishBlur = () => {
    blurTimerRef.current = null
    const active = document.activeElement
    if (active instanceof Node && (rootRef.current?.contains(active) || menuRef.current?.contains(active))) return
    // Native scrollbar drags can report a null relatedTarget while the pointer
    // is still over the portalled menu. Keep the editor alive in that case.
    if (menuRef.current?.matches(':hover')) return
    setOpen(false)
    onBlur?.()
  }
  const handleBlur = (event: FocusEvent) => {
    const target = event.relatedTarget
    if (target instanceof Node && (rootRef.current?.contains(target) || menuRef.current?.contains(target))) return
    if (blurTimerRef.current !== null) window.clearTimeout(blurTimerRef.current)
    blurTimerRef.current = window.setTimeout(finishBlur, 0)
  }
  const items = buildItems(options, value, includeEmpty, emptyLabel)
  const displayed = searchable ? filterFieldSelectItems(items, query) : items
  const selected = items.find((item) => item.value === value) ?? items[0]
  const clipboardOptions = items.map((item) => item.value).filter(Boolean)
  useFieldSelectClipboard({
    enabled: clipboard,
    disabled,
    value,
    options: clipboardOptions,
    rootRef,
    menuRef,
    ignoreTargetRef: searchInputRef,
    onChange,
  })

  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent) => {
      const target = event.target as Node
      const insideMenu = menuRef.current?.contains(target) || menuRef.current?.matches(':hover')
      if (!rootRef.current?.contains(target) && !insideMenu) {
        setOpen(false)
        onBlur?.()
      }
    }
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      rootRef.current?.querySelector<HTMLButtonElement>('[role="combobox"]')?.focus()
      onCancel?.()
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', escape, true)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', escape, true)
      if (blurTimerRef.current !== null) window.clearTimeout(blurTimerRef.current)
    }
  }, [open, onBlur, onCancel])

  useLayoutEffect(() => {
    if (!open || !rootRef.current) return
    const updatePosition = () => {
      const root = rootRef.current
      const anchor = anchorSelector ? root?.closest(anchorSelector) ?? root : root
      const rect = anchor?.getBoundingClientRect()
      if (!rect) return
      // Keep long candidates readable while staying inside the viewport.
      const width = Math.min(Math.max(rect.width, menuHint ? 300 : searchScope ? 156 : 220), Math.max(0, window.innerWidth - 16))
      const position = popupMenuPosition(rect, { width: window.innerWidth, height: window.innerHeight }, { menuWidth: width, preferredHeight: searchScope ? 300 : 320, gap: 4 })
      setMenuStyle({
        position: 'fixed',
        left: position.left,
        width,
        maxHeight: position.maxHeight,
        zIndex: menuZIndex,
        ...(position.placement === 'below' ? { top: position.top } : { bottom: position.bottom }),
      })
    }
    updatePosition()
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [open, anchorSelector, menuZIndex, searchScope, menuHint])

  useLayoutEffect(() => {
    if (!open || menuStyle.position !== 'fixed') return
    const option = menuRef.current?.querySelector('[data-highlighted="true"]')
    if (!(option instanceof HTMLElement)) return
    const scroller = menuHint || searchable ? option.parentElement : menuRef.current
    if (!scroller) return
    const bounds = scroller.getBoundingClientRect()
    const target = option.getBoundingClientRect()
    if (target.top < bounds.top) scroller.scrollTop += target.top - bounds.top
    else if (target.bottom > bounds.bottom) scroller.scrollTop += target.bottom - bounds.bottom
  }, [highlighted, open, menuStyle.position, menuStyle.maxHeight, menuHint, searchable])

  useEffect(() => {
    if (!open) setQuery('')
  }, [open])

  useLayoutEffect(() => {
    if (open && searchable) searchInputRef.current?.focus()
  }, [open, searchable])

  const openMenu = (initialQuery = '') => {
    if (disabled) return
    setQuery(initialQuery)
    const nextItems = searchable && initialQuery ? filterFieldSelectItems(items, initialQuery) : items
    const nextIndex = Math.max(0, nextItems.findIndex((item) => item.value === selected.value))
    setHighlighted(nextIndex)
    setOpen(true)
  }

  const choose = (next: string) => {
    onChange(next)
    // Inline editors keep focus until the user leaves the cell.
    if (onBlur) rootRef.current?.querySelector<HTMLButtonElement>('[role="combobox"]')?.focus()
    setOpen(false)
  }

  const moveHighlight = (delta: number) => {
    setHighlighted((current) => {
      if (!displayed.length) return 0
      const next = current + delta
      if (next < 0) return displayed.length - 1
      if (next >= displayed.length) return 0
      return next
    })
  }

  const onListKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (disabled || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (!open) openMenu()
      else moveHighlight(1)
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) openMenu()
      else moveHighlight(-1)
      return
    }
    if (event.key === 'Home' && open) {
      event.preventDefault()
      setHighlighted(0)
      return
    }
    if (event.key === 'End' && open) {
      event.preventDefault()
      if (displayed.length) setHighlighted(displayed.length - 1)
      return
    }
    if ((event.key === 'Enter' || (event.key === ' ' && event.currentTarget instanceof HTMLButtonElement)) && open) {
      event.preventDefault()
      const next = displayed[highlighted]?.value
      if (next !== undefined) choose(next)
      return
    }
    if (event.key === 'Enter' || event.key === ' ') {
      if (event.currentTarget instanceof HTMLInputElement) return
      event.preventDefault()
      openMenu()
    }
  }

  const clearOnDelete = (event: KeyboardEvent) => {
    if (!onClear || !value || disabled || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.ctrlKey || event.metaKey || event.altKey || (event.key !== 'Backspace' && event.key !== 'Delete') || open && query !== '') return false
    event.preventDefault()
    event.stopPropagation()
    onClear()
    return true
  }
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
    if (clearOnDelete(event)) return
    if (event.key === 'Escape' && onCancel) {
      event.preventDefault()
      event.stopPropagation()
      onCancel()
      return
    }
    if (searchable && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault()
      openMenu(event.key)
      return
    }
    onListKeyDown(event)
    if (event.defaultPrevented || event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return
    const now = Date.now()
    const nextQuery = now - typeaheadRef.current.at < 700 ? `${typeaheadRef.current.query}${event.key}` : event.key
    typeaheadRef.current = { query: nextQuery, at: now }
    const match = items.findIndex((item) => item.label.toLowerCase().startsWith(nextQuery.toLowerCase()))
    if (match < 0) return
    event.preventDefault()
    if (!open) {
      setHighlighted(match)
      setOpen(true)
      return
    }
    setHighlighted(match)
  }

  const optionsList = (
    <>
      {displayed.map((item, index) => {
        const checked = item.value === selected.value
        const active = index === highlighted
        return (
          <button
            key={`${item.value}:${item.label}`}
            type="button"
            role="option"
            aria-selected={checked}
            tabIndex={searchScope ? -1 : undefined}
            id={searchScope ? `${listId}-${index}` : undefined}
            data-highlighted={active ? 'true' : undefined}
            onMouseEnter={() => setHighlighted(index)}
            onClick={() => choose(item.value)}
            className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm leading-5 ${
              active ? 'bg-brand-surface text-brand-ink' : checked ? (searchScope ? 'bg-brand-surface text-brand' : 'text-brand-ink') : 'text-text hover:bg-brand-surface'
            }`}
          >
            <span className={`min-w-0 flex-1 ${searchScope ? 'break-words' : 'whitespace-nowrap'}`}>{renderOption ? renderOption(item) : item.label}</span>
            {checked && <Check size={14} className="shrink-0 text-brand" />}
          </button>
        )
      })}
      {searchable && displayed.length === 0 && <div className="px-2.5 py-2 text-sm text-muted">无匹配项</div>}
    </>
  )

  const menu = open ? createPortal(
    <div
      ref={menuRef}
      data-field-select-menu="true"
      style={menuStyle}
      className={`ui-menu rounded-md border border-border bg-white shadow-xl shadow-brand-ink/10 ${searchable || menuHint ? 'flex flex-col p-1' : 'overflow-y-auto p-1'}`}
    >
      {searchable ? (
        <>
          <div className="shrink-0 p-1">
            <input
              ref={searchInputRef}
              aria-label={`搜索${ariaLabel}`}
              placeholder="搜索"
              value={query}
              autoComplete="off"
              onChange={(event) => {
                setQuery(event.target.value)
                setHighlighted(0)
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
                if (clearOnDelete(event)) return
                if (event.key === 'Escape') {
                  event.preventDefault()
                  event.stopPropagation()
                  setOpen(false)
                  return
                }
                onListKeyDown(event)
              }}
              className="h-8 w-full rounded-md border border-border px-2 text-sm text-ink outline-none placeholder:text-muted focus:border-brand-soft focus:ring-2 focus:ring-brand-surface-hover"
            />
          </div>
          <div id={listId} role="listbox" aria-label={ariaLabel} className="min-h-0 flex-1 overflow-y-auto">
            {optionsList}
          </div>
        </>
      ) : (
        <div id={listId} role="listbox" aria-label={ariaLabel} className={menuHint ? 'min-h-0 overflow-y-auto' : undefined}>
          {optionsList}
        </div>
      )}
      {menuHint && <p id={`${listId}-hint`} className="mt-1 max-h-[40%] shrink-0 overflow-y-auto border-t border-border px-2.5 py-2 text-xs leading-5 text-muted">{menuHint}</p>}
    </div>,
    document.body,
  ) : null

  return (
    <div ref={rootRef} className={searchScope ? 'relative shrink-0' : 'relative'} onBlur={onBlur || searchScope ? handleBlur : undefined}>
      <button
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-describedby={open && menuHint ? `${listId}-hint` : undefined}
        aria-activedescendant={searchScope && open ? `${listId}-${highlighted}` : undefined}
        aria-invalid={invalid || undefined}
        data-value={selected.value}
        disabled={disabled}
        onClick={() => { if (open) setOpen(false); else openMenu() }}
        onKeyDown={onKeyDown}
        className={searchScope ? `flex h-7 max-w-[108px] cursor-pointer items-center gap-1 rounded-[5px] border px-2 text-left text-xs font-medium outline-none transition focus-visible:ring-2 focus-visible:ring-focus ${
          open ? 'border-focus bg-brand-surface-hover text-brand' : selected.label === '全部' ? 'border-transparent bg-surface-muted text-text hover:bg-brand-surface hover:text-brand' : 'border-brand/30 bg-brand-surface text-brand'
        }` : `flex ${size === 'sm' ? 'h-9' : 'h-10'} w-full items-center gap-2 rounded-md border px-3 text-left text-sm text-ink outline-none transition disabled:cursor-default disabled:opacity-100 ${
          invalid
            ? 'border-[#d96953] bg-[#fffaf8] hover:border-[#d96953] focus-visible:border-[#d96953] focus-visible:ring-2 focus-visible:ring-[#f8d4cc] disabled:bg-[#fffaf8] disabled:hover:border-[#d96953]'
            : 'border-border bg-white hover:border-[#8bc7b7] focus-visible:border-brand-soft focus-visible:ring-2 focus-visible:ring-brand-surface-hover disabled:bg-surface-muted disabled:hover:border-border'
        }`}
      >
        <span className={`min-w-0 flex-1 truncate ${searchScope ? '' : selected.value ? 'text-ink' : 'text-muted'}`}>{renderValue ? renderValue(selected) : selected.label}</span>
        <ChevronDown size={searchScope ? 13 : 14} className={`shrink-0 transition-transform duration-200 ${searchScope ? '' : 'text-muted'} ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      {menu}
    </div>
  )
}
