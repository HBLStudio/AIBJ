import type { ButtonHTMLAttributes, ComponentProps } from 'react'
import { UiButton } from './UiButton'
import { useWorkspaceActionMenu } from './workspaceActionMenuContext'

const itemClass = 'flex min-h-9 w-full items-center gap-2 rounded-control px-2.5 py-2 text-left text-sm font-medium hover:bg-brand-surface focus:bg-brand-surface focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent'

export function WorkspaceActionButton({ icon: Icon, iconSize = 16, variant, size, className, children, onClick, ...props }: ComponentProps<typeof UiButton>) {
  const menu = useWorkspaceActionMenu()
  if (!menu) return <UiButton icon={Icon} iconSize={iconSize} variant={variant} size={size} className={className} onClick={onClick} {...props}>{children}</UiButton>
  return <button {...props} type="button" role="menuitem" tabIndex={-1} className={`${itemClass} ${variant === 'danger' ? 'text-danger' : 'text-ink'}`} onClick={(event) => {
    menu.close(true)
    onClick?.(event)
  }}>{Icon && <Icon size={iconSize} className="shrink-0" aria-hidden="true" />}{children}</button>
}

export function WorkspaceIconAction({ menuLabel, danger = false, children, onClick, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { menuLabel: string; danger?: boolean }) {
  const menu = useWorkspaceActionMenu()
  if (!menu) return <button type="button" onClick={onClick} {...props}>{children}</button>
  return <button {...props} type="button" aria-label={undefined} role="menuitem" tabIndex={-1} className={`${itemClass} ${danger ? 'text-danger' : 'text-ink'}`} onClick={(event) => {
    menu.close(true)
    onClick?.(event)
  }}>{children}<span>{menuLabel}</span></button>
}
