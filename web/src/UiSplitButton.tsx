import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, type LucideIcon } from 'lucide-react'
import { UiButton, uiButtonClass, type UiButtonVariant } from './UiButton'
import { WorkspaceActionButton } from './WorkspaceActionButton'
import { useWorkspaceActionMenu } from './workspaceActionMenuContext'

export function UiSplitButton({
  variant = 'secondary',
  icon,
  label,
  menuAriaLabel,
  items,
  disabled = false,
  title,
  onClick,
}: {
  variant?: UiButtonVariant
  icon?: LucideIcon
  label: ReactNode
  menuAriaLabel: string
  items: Array<{ label: string; icon?: LucideIcon; onSelect: () => void; disabled?: boolean; variant?: UiButtonVariant }>
  disabled?: boolean
  title?: string
  onClick: () => void
}) {
  const [open, setOpen] = useState(false)
  const actionMenu = useWorkspaceActionMenu()
  const rootRef = useRef<HTMLDivElement>(null)
  const menuId = useId()
  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent) => {
      if (rootRef.current?.contains(event.target as Node)) return
      setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  const caretClass = variant === 'primary'
    ? 'rounded-l-none border-l border-white/25 px-2'
    : 'rounded-l-none border-l-0 px-2'
  if (actionMenu) return <>
    <WorkspaceActionButton variant={variant} icon={icon} disabled={disabled} title={title} onClick={onClick}>{label}</WorkspaceActionButton>
    {items.map((item) => <WorkspaceActionButton key={item.label} variant={item.variant} icon={item.icon ?? icon} disabled={disabled || item.disabled} title={title} onClick={item.onSelect}>{item.label}</WorkspaceActionButton>)}
  </>
  return (
    <div ref={rootRef} className="relative inline-flex">
      <UiButton variant={variant} icon={icon} disabled={disabled} title={title} className="rounded-r-none" onClick={onClick}>
        {label}
      </UiButton>
      <button
        type="button"
        disabled={disabled}
        aria-label={menuAriaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        className={uiButtonClass(variant, caretClass)}
        onClick={() => setOpen((value) => !value)}
      >
        <ChevronDown size={14} aria-hidden="true" />
        <span className="sr-only">{menuAriaLabel}</span>
      </button>
      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label={menuAriaLabel}
          className="absolute right-0 top-[calc(100%+4px)] z-20 min-w-full rounded-md border border-border bg-white py-1 shadow-lg"
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              className={`flex w-full px-3 py-2 text-left text-sm disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-white ${item.variant === 'danger' ? 'text-danger hover:bg-danger-surface' : item.variant === 'warning' ? 'text-warning hover:bg-warning-surface' : 'text-ink-strong hover:bg-brand-surface'}`}
              onClick={() => {
                if (item.disabled) return
                setOpen(false)
                item.onSelect()
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
