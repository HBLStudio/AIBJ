import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { Check, ChevronDown, Factory, Lock, MessageSquareText, Tag } from 'lucide-react'
import { createPortal } from 'react-dom'
import { composerCommentTypeOptions, type ComposerCommentType } from './commentTypeTags'

const TYPE_ICONS = {
  general: MessageSquareText,
  quoter_note: Tag,
  supplier_note: Factory,
  private: Lock,
} as const

export function CommentTypePicker({
  value,
  onChange,
  canMarkQuoterComment,
  disabled = false,
}: {
  value: ComposerCommentType
  onChange: (value: ComposerCommentType) => void
  canMarkQuoterComment: boolean
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({})
  const rootRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const options = composerCommentTypeOptions(canMarkQuoterComment)
  const selected = options.find((item) => item.value === value) ?? options[0]
  const SelectedIcon = TYPE_ICONS[selected.value]

  useEffect(() => {
    if (!canMarkQuoterComment && (value === 'quoter_note' || value === 'supplier_note')) onChange('general')
  }, [canMarkQuoterComment, onChange, value])

  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent) => {
      const target = event.target as Node
      if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', escape)
    return () => { window.removeEventListener('mousedown', close); window.removeEventListener('keydown', escape) }
  }, [open])

  useLayoutEffect(() => {
    if (!open || !rootRef.current) return
    const updatePosition = () => {
      const rect = rootRef.current?.getBoundingClientRect()
      const menu = menuRef.current
      if (!rect) return
      const menuWidth = Math.max(menu?.offsetWidth ?? 0, rect.width)
      const menuHeight = menu?.offsetHeight ?? 0
      const gap = 4
      const left = Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - menuWidth - 8))
      const above = rect.top - menuHeight - gap
      const top = above >= 8 ? above : Math.min(rect.bottom + gap, window.innerHeight - menuHeight - 8)
      setMenuStyle({ position: 'fixed', top, left, zIndex: 80 })
    }
    updatePosition()
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [open])

  const menu = open ? createPortal(
    <div ref={menuRef} role="listbox" aria-label="评论类型" style={menuStyle} className="w-max min-w-[10.5rem] overflow-hidden rounded-lg border border-[#d7e0df] bg-white p-1 shadow-xl shadow-[#17352b]/10">
      {options.map((option) => {
        const Icon = TYPE_ICONS[option.value]
        const checked = option.value === selected.value
        return (
          <button
            key={option.value}
            type="button"
            role="option"
            aria-selected={checked}
            onClick={() => { onChange(option.value); setOpen(false) }}
            className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs leading-4 whitespace-nowrap ${checked ? 'bg-[#edf6ef] text-[#1f5f46]' : 'text-[#40525b] hover:bg-[#f2f8f5]'}`}
          >
            <Icon size={14} className="shrink-0" aria-hidden="true" />
            <span className="flex-1">{option.label}</span>
            {checked && <Check size={14} className="shrink-0 text-[#087f68]" />}
          </button>
        )
      })}
    </div>,
    document.body,
  ) : null

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="评论类型"
        title={selected.label}
        disabled={disabled}
        onClick={() => { if (!disabled) setOpen((current) => !current) }}
        className={`flex h-8 items-center gap-1 rounded-md px-2 text-xs font-medium leading-4 whitespace-nowrap disabled:opacity-50 ${
          selected.value === 'quoter_note' ? 'bg-[#f6f1ff] text-[#6844a3]'
            : selected.value === 'supplier_note' ? 'bg-[#eef8f3] text-[#1f6f5a]'
              : selected.value === 'private' ? 'bg-[#f4f6f7] text-[#5b6f78]'
                : 'text-[#607078] hover:bg-[#ecfaf4] hover:text-[#087f68]'
        }`}
      >
        <SelectedIcon size={14} className="shrink-0" aria-hidden="true" />
        <span>{selected.label}</span>
        <ChevronDown size={12} className="shrink-0 opacity-70" aria-hidden="true" />
      </button>
      {menu}
    </div>
  )
}
