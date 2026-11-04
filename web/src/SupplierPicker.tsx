import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'

export type SupplierChoice = { name: string }

function normalizeSearchText(value: string) {
  return value.normalize('NFKC').trim().toLocaleLowerCase()
}

export function SupplierPicker({
  options,
  value,
  onChange,
  disabled = false,
  size = 'default',
}: {
  options: SupplierChoice[]
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  size?: 'default' | 'detail'
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const suppliers = useMemo(() => options.filter((item) => item.name.trim()), [options])
  const normalizedQuery = normalizeSearchText(query)
  const filtered = suppliers.filter((item) => normalizeSearchText(item.name).includes(normalizedQuery))

  useEffect(() => {
    if (!open) return
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', closeOnOutsideClick)
    return () => window.removeEventListener('mousedown', closeOnOutsideClick)
  }, [open])

  const selectSupplier = (name: string) => {
    onChange(name)
    setQuery('')
    setOpen(false)
  }

  const openOptions = () => {
    if (disabled) return
    setOpen(true)
    setQuery('')
    setActiveIndex(0)
  }

  const handleFocus = () => {
    if (!open) openOptions()
  }

  return (
    <div ref={rootRef} className={`relative ${size === 'detail' ? 'mt-2' : 'mt-1'}`}>
      <div className={`flex ${size === 'detail' ? 'h-11 rounded-lg border-[#cbdad5]' : 'h-9 rounded-md border-[#dce5e6]'} items-center border bg-white transition-colors ${open ? 'border-[#087f68] ring-2 ring-[#087f68]/10' : size === 'detail' ? 'hover:border-[#087f68]' : 'hover:border-[#8fbcb0]'} ${disabled ? 'bg-[#f8fafb] opacity-60' : ''}`}>
        <Search size={15} className="ml-2.5 shrink-0 text-[#607078]" aria-hidden="true" />
        <input
          ref={inputRef}
          role="combobox"
          aria-label="供应商"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls="production-supplier-options"
          aria-activedescendant={open && filtered[activeIndex] ? `production-supplier-option-${activeIndex}` : undefined}
          autoComplete="off"
          disabled={disabled}
          value={open ? query : value}
          onFocus={handleFocus}
          onChange={(event) => {
            setQuery(event.target.value)
            onChange('')
            setActiveIndex(0)
            setOpen(true)
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault()
              if (!open) openOptions()
              else setActiveIndex((index) => Math.min(index + 1, filtered.length - 1))
            } else if (event.key === 'ArrowUp') {
              event.preventDefault()
              setActiveIndex((index) => Math.max(index - 1, 0))
            } else if (event.key === 'Enter' && open) {
              event.preventDefault()
              const active = filtered[activeIndex]
              if (active) selectSupplier(active.name)
            } else if (event.key === 'Escape' && open) {
              event.preventDefault()
              setOpen(false)
              setQuery('')
            }
          }}
          placeholder={suppliers.length ? '搜索或选择供应商' : '请先维护供应商花名册'}
          className={`h-full min-w-0 flex-1 bg-transparent ${size === 'detail' ? 'px-3 text-[#30434a]' : 'px-2 text-[#40525b]'} text-sm outline-none placeholder:text-[#7b898e] disabled:cursor-not-allowed`}
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label={open ? '收起供应商选项' : '展开供应商选项'}
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => open ? setOpen(false) : openOptions()}
          className={`grid ${size === 'detail' ? 'size-9' : 'size-8'} shrink-0 place-items-center text-[#607078] disabled:cursor-not-allowed`}
        >
          <ChevronDown size={15} className={`transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
      </div>
      {open && (
        <ul
          id="production-supplier-options"
          role="listbox"
          aria-label="供应商候选项"
          className="absolute left-0 top-full z-[130] mt-1 max-h-56 w-full overflow-y-auto rounded-md border border-[#d7e0df] bg-white p-1 shadow-xl shadow-[#17352b]/10"
        >
          {filtered.map((item, index) => (
            <li key={item.name} role="presentation">
              <button
                id={`production-supplier-option-${index}`}
                type="button"
                role="option"
                aria-selected={item.name === value}
                onMouseEnter={() => setActiveIndex(index)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => selectSupplier(item.name)}
                className={`flex min-h-9 w-full items-center rounded px-2.5 text-left text-sm transition-colors ${activeIndex === index ? 'bg-[#eef8f5] text-[#1f6f5a]' : 'text-[#40525b] hover:bg-[#f2f8f5]'}`}
              >
                <span className="min-w-0 flex-1 truncate">{item.name}</span>
                {item.name === value && <Check size={15} className="ml-2 shrink-0 text-[#087f68]" aria-hidden="true" />}
              </button>
            </li>
          ))}
          {!filtered.length && <li role="status" className="px-2.5 py-3 text-center text-xs text-[#607078]">未找到供应商</li>}
        </ul>
      )}
    </div>
  )
}
