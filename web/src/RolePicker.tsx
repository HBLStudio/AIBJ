import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { createPortal } from 'react-dom'
import { PERSONNEL_ROLES, normalizePersonnelRoleCodes, type PersonnelRoleCode } from '../../shared/roles'
import { popupMenuPosition } from './popupMenuPosition'

function roleLabel(codes: string[]) {
  const names = PERSONNEL_ROLES.filter((role) => codes.includes(role.code)).map((role) => role.name)
  return names.length ? names.join('、') : '未分配'
}

export function RolePicker({
  value,
  onChange,
  ariaLabel,
  disabled = false,
}: {
  value: string[]
  onChange: (value: string[]) => void
  ariaLabel: string
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({})
  const rootRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const selected = normalizePersonnelRoleCodes(value)
  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent) => {
      const target = event.target as Node
      if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); triggerRef.current?.focus() } }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', escape)
    menuRef.current?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true })
    return () => { window.removeEventListener('mousedown', close); window.removeEventListener('keydown', escape) }
  }, [open])
  useLayoutEffect(() => {
    if (!open || !rootRef.current) return
    const updatePosition = () => {
      const rect = rootRef.current?.getBoundingClientRect()
      if (!rect) return
      const width = Math.max(rect.width, 220)
      const position = popupMenuPosition(rect, { width: window.innerWidth, height: window.innerHeight }, { menuWidth: width, preferredHeight: 288, gap: 6 })
      setMenuStyle({
        position: 'fixed',
        left: position.left,
        width,
        maxHeight: position.maxHeight,
        zIndex: 80,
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
  }, [open])
  const toggle = (code: PersonnelRoleCode) => {
    onChange(selected.includes(code) ? selected.filter((item) => item !== code) : normalizePersonnelRoleCodes([...selected, code]))
  }
  const summary = roleLabel(selected)
  const menu = open ? createPortal(<div ref={menuRef} role="listbox" aria-label={ariaLabel} aria-multiselectable="true" style={menuStyle} className="max-h-72 overflow-y-auto rounded-md border border-[#d7e0df] bg-white p-1 shadow-xl shadow-[#17352b]/10">
    {PERSONNEL_ROLES.map((role) => {
      const checked = selected.includes(role.code)
      return <label key={role.code} className="flex cursor-pointer items-center gap-2 rounded px-2 py-2 text-sm text-[#40525b] hover:bg-[#f2f8f5]">
        <input type="checkbox" checked={checked} onChange={() => toggle(role.code)} className="size-3.5 accent-[#087f68]" />
        <span className="min-w-0 flex-1">{role.name}</span>
        {checked && <Check size={14} className="ml-auto text-[#087f68]" />}
      </label>
    })}
  </div>, document.body) : null
  return <div ref={rootRef} className="relative w-44">
    <button ref={triggerRef} type="button" aria-haspopup="listbox" aria-expanded={open} aria-label={ariaLabel} title={summary} disabled={disabled} onClick={() => { if (!disabled) setOpen((current) => !current) }} className="flex h-9 w-full items-center gap-2 rounded-md border border-[#dce5e6] bg-white px-2 text-left text-sm text-[#40525b] hover:border-[#8fbcb0] disabled:cursor-not-allowed disabled:bg-[#f8fafb] disabled:opacity-50">
      <span className={`min-w-0 flex-1 truncate ${selected.length ? 'text-[#40525b]' : 'text-[#607078]'}`}>{summary}</span>
      <ChevronDown size={14} className="ml-auto shrink-0 text-[#607078]" />
    </button>
    {menu}
  </div>
}
